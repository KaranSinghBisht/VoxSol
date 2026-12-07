# Sanctions screening

VoxSol screens the user's own wallet and every address a send credits against the Solana addresses on OFAC's SDN list. Screening answers `clear`, `listed` or `cannot_say`, and only `clear` lets money move (`screen.ts`).

The list comes from OFAC's own `SDN_XML.ZIP` (`server/fetch-list.ts`). A refresh, meant to run daily, downloads it, reads its Solana keys two ways (the parser and a scan of the whole text), keeps the union of both, and stores it only if the file is whole (`server/refresh.ts`). A stored list can clear addresses for 72 hours after it was last fetched; after that every send and swap is refused until a refresh succeeds.

## Runbook

The refresh runs as the job `/api/jobs/sanctions-refresh`; [the jobs README](../jobs/README.md) has its schedule, what its answers mean, and where an alert shows. Every refresh logs one line, `jobs.sanctions_refresh` (`refreshLogFields`), with `alert: true` when it raised an alert. A run that kept the last good list always alerts, and so does a new list (`updated`) with any warning. The same list confirmed again (`unchanged`) alerts when its warnings differ from the last ones raised about it, then once a week while they stand (`memory` says `new`, `reminder` or `repeat`). The store keeps the list, the download's `Last-Modified` and `ETag`, and that memory in one transaction, and never replaces a newer list with an older one: a refresh that loses that race logs `status: superseded` and stores nothing. Act on the first alert: every hour spent waiting comes out of the 72.

### The list was kept (`status: kept_last_good`)

The stored list stays in use, unchanged. Nothing is lost unless this repeats for 72 hours.

| `problem`                                                                          | What it means                                                                          | What to do                                                                                                                                                                 |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `download_timeout`, `download_network`, `download_status`                          | Treasury's site or its storage didn't answer                                           | Check https://sanctionslistservice.ofac.treas.gov in a browser. If it is up, force a refresh. If it is down, wait and force one when it is back                            |
| `download_redirect_refused`                                                        | OFAC sent the download somewhere other than the two hosts allowed                      | Open the service's SDN page in a browser and see where the zip comes from. If OFAC moved its storage, add the exact new host to `OFAC_DOWNLOAD_HOSTS` in a reviewed change |
| `download_too_large`, `zip_*`, `not_utf8`                                          | The file isn't the zip OFAC normally publishes                                         | Download `SDN_XML.ZIP` by hand and look. A format change needs a code change; anything else, force a refresh later                                                         |
| `not_sdn_xml`, `truncated`, `no_publish_date`, `no_record_count`, `count_mismatch` | The file inside isn't a whole SDN.XML                                                  | Usually a broken publication: force a refresh in an hour. If it repeats, OFAC changed the format, and the parser needs a change                                            |
| `shrank`, `too_small`                                                              | Far fewer entries or addresses than the list kept (or, for a first list, the minimums) | Compare with OFAC's recent actions. A real mass delisting is rare: if it happened, the thresholds in `server/acceptance.ts` need a reviewed change                         |
| `older_than_last_good`, `publish_date_ahead`                                       | The file's date is before the one kept, or in the future                               | A stale cache or mirror: force a refresh later. Check `downloadLastModified` and `downloadEtag` in the log line against the last success                                   |
| `store_unavailable`, `store_write_failed`                                          | The database couldn't be read or written                                               | Fix the database, then force a refresh                                                                                                                                     |

### The list was stored, with a warning (`warnings`)

| Warning                  | What it means                                                                                                | What to do                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keys_differ`            | The parser and the text scan found different Solana keys. The list holds both, so it blocks more, never less | Find the extra key in SDN.XML. Another chain's address that happens to look like a key is harmless; a Solana address the parser missed means it needs a fix |
| `unreadable_solana_ids`  | An address labelled SOL isn't a valid key. The list kept the last good list's addresses too                  | Find the entry in SDN.XML. If OFAC made a typo, report it to OFAC; a delisting won't take effect until the file reads cleanly                               |
| `listed_mint`            | A beta token's mint (SOL, USDC or USDT) is on the list                                                       | Pause trading in that token at once, then read OFAC's notice                                                                                                |
| `damaged_store_replaced` | The store held something that wasn't a list, and this download, held to the first-list rules, replaced it    | Find out what wrote to the store. Screening answered "cannot say" until this refresh                                                                        |
| `keys_removed`           | Addresses on the last good list are not on this one; the log carries only how many (`keysRemoved`)           | Check OFAC's recent actions for a delisting. If none explains it, find which address left in SDN.XML: a format change the parser missed needs a fix at once |

### Forcing a refresh

The refresh runs daily from Vercel's cron (`apps/web/vercel.json`, the route `/api/jobs/sanctions-refresh`), and the GitHub Actions workflow "Sanctions list refresh" (`.github/workflows/sanctions-refresh.yml`) calls the same route every 6 hours as a second trigger. To force one, run that workflow by hand from the repository's Actions tab ("Run workflow"). Don't call the route with `curl` from a laptop: the secret would sit in the shell history and the process list.

Request-time screening reads the list through `server/list-cache.ts`, which keeps a good list for one minute per server instance: a newly listed address applies everywhere a minute after the refresh stores it.

A damaged store needs no manual cleanup: the next refresh that passes the first-list rules replaces it. Until then screening answers "cannot say", so sends and swaps are refused; force a refresh to end that sooner.

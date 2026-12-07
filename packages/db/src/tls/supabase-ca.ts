/**
 * The root certificate that signs VoxSol's Supabase database and pooler
 * certificates, in PEM. Public, not a secret. Every connection verifies the
 * server against it, host name included (src/client.ts).
 *
 * Supabase publishes it only in each project's dashboard (Database
 * Settings, SSL Configuration, "Download certificate"; the file is named
 * prod-ca-2021.crt in their docs, https://supabase.com/docs/guides/platform/ssl-enforcement).
 * There is no public URL to fetch it from, and its docs don't say whether
 * it is the same for every project, so it can't be added before the
 * project exists. Until it is, it stays null, and createDb and the migrate
 * command refuse to connect (tls_ca_missing) instead of trusting any
 * server. When adding it, paste the PEM below and replace the three lines
 * here; a test checks the fingerprint against the certificate.
 *
 * Source: (not added yet)
 * SHA-256 fingerprint: (not added yet)
 * Expires: (not added yet)
 */
export const SUPABASE_ROOT_CA: string | null = null;

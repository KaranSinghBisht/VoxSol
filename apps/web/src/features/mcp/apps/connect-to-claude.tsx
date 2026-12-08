'use client';

import { useTranslations } from 'next-intl';
import { claudeCodeCommand } from './apps-model';
import { CopyLine } from './copy-line';

/**
 * "Connect to Claude", shown only while the switch is on. The steps follow
 * Claude's own pages, read 8 Dec 2026: a custom connector by URL
 * (claude.com/docs/connectors/custom/add-unlisted: Connectors, Add, Add
 * custom connector, the URL, Continue, Add, Connect) and Claude Code's
 * `claude mcp add --transport http <name> <url>` followed by `/mcp` to sign
 * in (code.claude.com/docs/en/mcp).
 */
export function ConnectToClaude({ connectorUrl }: { readonly connectorUrl: string }) {
  const t = useTranslations('ConnectedApps');
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3">
      <h3 className="font-semibold">{t('connectTitle')}</h3>
      <p className="text-muted-foreground">{t('connectIntro')}</p>
      <p>{t('claudeSteps')}</p>
      <CopyLine label={t('connectorLabel')} text={connectorUrl} />
      <p>{t('claudeCodeSteps')}</p>
      <CopyLine label={t('claudeCodeLabel')} text={claudeCodeCommand(connectorUrl)} />
    </div>
  );
}

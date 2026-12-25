// Minimal Bailian CLI entry embedded by dsh-bailian-quota.
//
// Instead of asking the user to install the global `bailian-cli` (whose
// postinstall downloads a docs Wiki), the plugin depends on the CLI's three
// runtime sub-packages directly and exposes only the commands the quota strip
// uses: OAuth login/status/logout and `usage token-plan`.

import { createCli, runToExit } from 'bailian-cli-runtime'
import { resolvePreControlPlane } from 'bailian-cli-core'
import { authLogin, authLogout, authStatus, usageTokenPlan } from 'bailian-cli-commands'

const commands = {
  'auth login': authLogin,
  'auth status': authStatus,
  'auth logout': authLogout,
  'usage token-plan': usageTokenPlan,
}

const cli = createCli(commands, {
  binName: 'bl',
  version: '2.28.0',
  clientName: 'bailian-cli',
  npmPackage: 'bailian-cli',
  preControlPlane: () => resolvePreControlPlane(process.env),
})

runToExit(cli)

# Bailian Token Plan Quota

Shows the monthly usage of your Alibaba Cloud Bailian **Token Plan personal** subscription in a slim bar at the bottom of DeepSeek Harness. One bar is shared by every conversation, workspace, and main panel, so it never remounts or flickers when you switch sessions.

## What you see

**Bottom bar** (the `shell.bottom` slot), left to right:

- the name “Bailian Token Plan”;
- used percentage, a progress meter, and used / total quota;
- the next reset time (hidden on narrow windows);
- the time of the last successful update and a refresh button.

At 80% used the meter and percentage switch to a warning colour; at 100% they switch to the error colour. Clicking the summary opens a details dialog with remaining quota, subscription period, auto-renew state, add-on quota, and the full update time.

## Where the data comes from

The plugin reuses the console session that the **official Bailian CLI (`bl`)** has already signed in on this machine:

1. read `aliyun_oauth.session_ref` from `~/.bailian/config.json`;
2. take the short-lived console token for this gateway from `session.consoleTokens` in `~/.bailian/oauth/<session_ref>.json`;
3. call the same console endpoints the Bailian web console uses:
   - `zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage` (monthly quota)
   - `zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/subscription` (plan details)
   - `zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/addon/summary` (add-ons)
4. normalise the responses into a quota snapshot that contains no token, and hand it to the UI.

Tokens are read only in the DSH host process and **never sent to the page context**. The plugin stores no password, key, or configuration of its own and does not modify anything under `~/.bailian`.

## Refresh and caching

- The bar polls every 30 seconds, pauses while the page is hidden, and catches up as soon as it becomes visible again.
- The host caches results for 25 seconds, shares one result across windows/tabs/UI regions, and coalesces concurrent refresh requests.
- “Refresh now” always asks the console again, even if a poll just succeeded; clicks made while a request is already in flight share that request instead of starting another.
- If the console token has expired, the host runs `bl usage token-plan --output json` once to let the official CLI renew its own session with its own refresh logic, then retries the endpoint.
- When a refresh fails, the last successful numbers stay visible together with a “Refresh failed” marker; stale data is never presented as fresh.

## Signing in and troubleshooting

This plugin deliberately has **no login screen**. Install the official CLI and sign in once:

```bash
npm install -g bailian-cli
bl auth login --oauth
```

The browser opens the Bailian console for OAuth and returns to the terminal. You can check the CLI with `bl usage token-plan`, then press “Refresh now” in the bar.

| Message in the UI | Meaning and remedy |
| --- | --- |
| Official Bailian CLI (bl) not found | No executable `bl` was found. Install Node.js, then `npm install -g bailian-cli`. If it lives elsewhere, set `BAILIAN_CLI_PATH` to the executable. |
| Not signed in to the Bailian console | No usable console session was found, or the token could not be refreshed. Run `bl auth login --oauth` and retry. |
| Network unreachable | The console request timed out or failed to connect. Check the network or proxy. |
| Console returned no usable quota data | The API replied with an error or a changed shape. Run `bl usage token-plan` in a terminal to confirm the official CLI works. |

If the plan or add-on request fails but the usage request succeeds, the bar still shows the quota and the details dialog notes that some plan details could not be read.

## Scope and limitations

- Only the **Token Plan personal** console is supported; team seats, enterprise editions and ordinary pay-as-you-go billing are out of scope.
- The number is the **monthly plan quota** reported by the console usage endpoint, not the token usage of the current DSH session; the two use different accounting and will not match.
- No private signing or login bypass is involved. If Alibaba changes the console endpoints or fields, this plugin may need a matching update.
- Every authenticated user of this DSH web UI sees the same bar; the data belongs to the console account on the machine running DSH.

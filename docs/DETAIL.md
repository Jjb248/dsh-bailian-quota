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

The plugin uses bundled **official Bailian CLI runtime packages** (`bailian-cli` 2.28.0 family) to reuse the Bailian console session on this machine. No global `bl` installation is required:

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

Install entry: paste the jsDelivr URL of this repository's `release/` tarball into the DSH plugin manager (recommended; no direct git access to GitHub required), or paste the GitHub repository URL. Installation only needs npm registry access to download the bundled CLI dependencies; a global `bl` is not required.

The official Bailian CLI dependencies are bundled and installed with the plugin. You do not need to run `npm install -g` or open a terminal.

1. While signed out, the bottom bar offers **Sign in** (the details dialog footer has the same action). Clicking it makes the host start the official OAuth flow in the background and open the browser. If the browser does not open automatically, the waiting card shows an “Open the sign-in page” link.
2. Finish signing in / authorizing Bailian with your Alibaba Cloud account in the browser. The dialog shows “Waiting for Bailian sign-in…”. Within about 1.5 seconds of completion the plugin notices success, refreshes the quota, and returns to the normal bar.
3. If the attempt runs longer than 16 minutes or the login process exits early, the card reports a timeout or failure. Choose “Sign in again” to retry, or “Cancel sign-in” to stop the background process and return to the signed-out state without touching existing credentials.

Credentials live only in `~/.bailian`, managed by the official CLI and read by the DSH host; the page never receives tokens, and this plugin does not modify that directory. You can close the browser tab after signing in.

| Message in the UI | Meaning and remedy |
| --- | --- |
| Not signed in to the Bailian console | No usable console session was found, or the token could not be refreshed. Click “Sign in” in the bar or dialog and try again. |
| The bundled Bailian CLI is unavailable | The bundled dependency is missing or cannot start. Reinstall or update the plugin, then try again. |
| Network unreachable | The console request timed out or failed to connect. Check the network or proxy. |
| Console returned no usable quota data | The API replied with an error or a changed shape. Try again later; if it keeps failing, report the issue with the plugin. |

If the plan or add-on request fails but the usage request succeeds, the bar still shows the quota and the details dialog notes that some plan details could not be read.

## Scope and limitations

- Only the **Token Plan personal** console is supported; team seats, enterprise editions and ordinary pay-as-you-go billing are out of scope.
- First-time sign-in depends on the official CLI's browser OAuth flow; it cannot complete while completely offline or when the Alibaba Cloud sign-in page cannot be opened.
- The number is the **monthly plan quota** reported by the console usage endpoint, not the token usage of the current DSH session; the two use different accounting and will not match.
- No private signing or login bypass is involved. If Alibaba changes the console endpoints or fields, this plugin may need a matching update.
- Every authenticated user of this DSH web UI sees the same bar; the data belongs to the console account on the machine running DSH.

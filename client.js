// Client half of dsh-bailian-quota.
//
// This file is loaded by DSH's client module loader (no bundler, no JSX) and
// registers one always-visible quota strip in the `shell.bottom` slot. All
// network access goes to the plugin's own host routes; no credential ever
// reaches the browser context.

window.__ModuleLoader__.load({
  id: 'dsh-bailian-quota',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { Fragment, useCallback, useEffect, useRef, useState } = React

    const STATE_URL = '/plugins/dsh-bailian-quota/state'
    const REFRESH_URL = '/plugins/dsh-bailian-quota/refresh'
    const LOGIN_URL = '/plugins/dsh-bailian-quota/login'
    const POLL_MS = 30_000
    const LOGIN_POLL_MS = 1_500
    const WARN_PERCENT = 80
    const DANGER_PERCENT = 100

    const EN = {
      'bar.name': 'Bailian Token Plan',
      'bar.loading': 'Reading quota…',
      'bar.used': 'Used {percent}',
      'bar.of': '{used} / {total}',
      'bar.reset': 'Resets {date}',
      'bar.updated': 'Updated {time}',
      'bar.updatedTitle': 'Last successful update: {time}',
      'bar.stale': 'Refresh failed',
      'bar.unavailable': 'Quota unavailable',
      'bar.refresh': 'Refresh quota now',
      'bar.open': 'Open quota details',
      'dialog.title': 'Bailian Token Plan quota',
      'dialog.close': 'Close',
      'dialog.used': 'Monthly quota used',
      'dialog.usedOf': '{used} of {total} used',
      'dialog.remaining': 'Remaining quota',
      'dialog.resetsAt': 'Next reset',
      'dialog.period': 'Subscription period',
      'dialog.autoRenew': 'Auto-renew',
      'dialog.addon': 'Add-on quota',
      'dialog.addonValue': '{remaining} remaining ({active} active)',
      'dialog.addonNone': 'None',
      'dialog.updatedAt': 'Last updated',
      'dialog.partial': 'Some plan details could not be read; only the available quota is shown.',
      'dialog.loading': 'Reading quota…',
      'dialog.noDataError': 'No quota data to show yet.',
      'dialog.errorTitle': 'Couldn’t read the quota',
      'dialog.staleTitle': 'Refresh failed; showing the last result',
      'dialog.refresh': 'Refresh now',
      'dialog.refreshing': 'Refreshing…',
      'dialog.sourceHint': 'Data from the Bailian console',
      'login.cta': 'Sign in',
      'login.action': 'Sign in to Bailian',
      'login.retry': 'Sign in again',
      'login.cancel': 'Cancel sign-in',
      'login.waiting': 'Finish the Alibaba Cloud sign-in in the browser window that just opened. This panel refreshes automatically.',
      'login.waitingNoUrl': 'Opening the Alibaba Cloud sign-in page…',
      'login.openManual': 'Browser didn’t open? Open the sign-in page',
      'login.success': 'Signed in. Refreshing the quota…',
      'login.timeout': 'Sign-in timed out. Please try again.',
      'login.failed': 'Sign-in didn’t complete. Please try again.',
      'login.unavailable': 'The bundled Bailian CLI is unavailable. Reinstall or update the plugin, then try again.',
      'plan.status.active': 'Active',
      'plan.status.expired': 'Expired',
      'plan.status.inactive': 'Inactive',
      'common.yes': 'On',
      'common.no': 'Off',
      'common.unknown': '—',
      'help.login': 'Click “Sign in to Bailian” to sign in to the Bailian console, then press Refresh now.',
      'help.cli': 'The bundled Bailian CLI components are missing or cannot start. Reinstall or update the plugin, then try again.',
      'help.network': 'Check your network or proxy settings, then try again.',
      'help.api': 'The Bailian console did not return usable quota data. Try again later.',
      'help.generic': 'Try signing in to Bailian again. If the problem persists, check the plugin details.',
    }
    const ZH = {
      'bar.name': '百炼 Token Plan',
      'bar.loading': '正在读取额度…',
      'bar.used': '已用 {percent}',
      'bar.of': '{used} / {total}',
      'bar.reset': '{date} 重置',
      'bar.updated': '更新于 {time}',
      'bar.updatedTitle': '上次成功更新：{time}',
      'bar.stale': '刷新失败',
      'bar.unavailable': '额度读取失败',
      'bar.refresh': '立即刷新额度',
      'bar.open': '查看额度详情',
      'dialog.title': '百炼 Token Plan 额度',
      'dialog.close': '关闭',
      'dialog.used': '本月已用额度',
      'dialog.usedOf': '已用 {used} / 共 {total}',
      'dialog.remaining': '剩余额度',
      'dialog.resetsAt': '下次重置时间',
      'dialog.period': '套餐周期',
      'dialog.autoRenew': '自动续费',
      'dialog.addon': '加购额度',
      'dialog.addonValue': '{remaining} 可用（{active} 个生效）',
      'dialog.addonNone': '无',
      'dialog.updatedAt': '更新时间',
      'dialog.partial': '部分套餐信息暂未取到，上面只显示了能读取到的额度。',
      'dialog.loading': '正在读取额度…',
      'dialog.noDataError': '暂时没有可显示的额度。',
      'dialog.errorTitle': '额度读取失败',
      'dialog.staleTitle': '刷新失败，显示的是上次数据',
      'dialog.refresh': '立即刷新',
      'dialog.refreshing': '刷新中…',
      'dialog.sourceHint': '数据来自百炼控制台',
      'login.cta': '登录',
      'login.action': '登录百炼',
      'login.retry': '重新登录',
      'login.cancel': '取消登录',
      'login.waiting': '请在刚打开的浏览器窗口中完成阿里云登录，完成后这里会自动刷新额度。',
      'login.waitingNoUrl': '正在打开阿里云登录页…',
      'login.openManual': '浏览器没有弹出？点此打开登录页',
      'login.success': '登录成功，正在刷新额度…',
      'login.timeout': '登录等待超时，请重试。',
      'login.failed': '登录未完成，请重试。',
      'login.unavailable': '内置百炼 CLI 组件不可用，请重新安装或更新插件后重试。',
      'plan.status.active': '生效中',
      'plan.status.expired': '已到期',
      'plan.status.inactive': '已失效',
      'common.yes': '已开启',
      'common.no': '未开启',
      'common.unknown': '—',
      'help.login': '点“登录百炼”完成百炼控制台登录，再点“立即刷新”。',
      'help.cli': '内置的百炼 CLI 组件缺失或无法启动，请重新安装或更新插件后重试。',
      'help.network': '请检查网络或代理设置后重试。',
      'help.api': '百炼控制台暂时没有返回可用的额度数据，请稍后重试。',
      'help.generic': '可以重新登录百炼后再试；若仍失败，请查看插件详情。',
    }
    const DICTS = { en: EN, zh: ZH }

    function interpolate(template, params) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) => (params && Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match))
    }

    function detectLang() {
      try {
        if (typeof document !== 'undefined') {
          const lang = (document.documentElement.getAttribute('lang') || '').toLowerCase()
          if (lang.startsWith('zh')) return 'zh'
          if (lang.startsWith('en')) return 'en'
        }
        const nav = (typeof navigator !== 'undefined' && (navigator.language || '')) || ''
        if (nav.toLowerCase().startsWith('zh')) return 'zh'
      } catch { /* fall through */ }
      return 'en'
    }

    // Prefer the host-bound translator from the slot registration; fall back to
    // our own dictionary if a host passes no `t` (e.g. a future slot signature).
    function makeTranslator(props, lang) {
      const hostT = props && typeof props.t === 'function' ? props.t : null
      return (key, params) => {
        if (hostT) {
          try {
            const value = hostT(key, params)
            if (typeof value === 'string' && value) return value
          } catch { /* fall back */ }
        }
        const dict = DICTS[lang] || EN
        return interpolate(dict[key] ?? EN[key] ?? key, params)
      }
    }

    function fmtNumber(value, lang, digits = 2) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      try {
        return new Intl.NumberFormat(lang === 'zh' ? 'zh-CN' : 'en-US', {
          minimumFractionDigits: 0,
          maximumFractionDigits: digits,
        }).format(value)
      } catch {
        return String(Math.round(value * 100) / 100)
      }
    }

    function fmtPercent(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      return `${value.toFixed(2)}%`
    }

    function clampPercent(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return 0
      return Math.max(0, Math.min(100, value))
    }

    function fmtDate(ms, lang, options) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return null
      const date = new Date(ms)
      if (Number.isNaN(date.getTime())) return null
      try {
        return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', { hourCycle: 'h23', ...options }).format(date)
      } catch {
        return date.toISOString()
      }
    }

    const fullDateTime = (ms, lang) => fmtDate(ms, lang, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const shortReset = (ms, lang) => fmtDate(ms, lang, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const clockTime = (ms, lang) => fmtDate(ms, lang, { hour: '2-digit', minute: '2-digit' })
    const dayDate = (ms, lang) => fmtDate(ms, lang, { year: 'numeric', month: 'short', day: 'numeric' })

    function specLabel(code) {
      if (typeof code !== 'string' || !code) return ''
      return code.charAt(0).toUpperCase() + code.slice(1)
    }

    function planStatusKey(status) {
      const s = String(status ?? '').toUpperCase()
      if (s === 'VALID' || s === 'ACTIVE' || s === 'NORMAL') return 'active'
      if (s === 'EXPIRED' || s === 'ENDED') return 'expired'
      if (s === 'INVALID' || s === 'CANCELLED' || s === 'CANCELED') return 'inactive'
      return null
    }

    function helpKeyFor(code) {
      if (code === 'not-logged-in' || code === 'auth') return 'help.login'
      if (code === 'cli-unavailable') return 'help.cli'
      if (code === 'network' || code === 'http') return 'help.network'
      if (code === 'api' || code === 'parse') return 'help.api'
      return 'help.generic'
    }

    function Svg({ size = 14, children, ...rest }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false, ...rest,
      }, children)
    }

    const refreshIcon = () => h(Svg, null,
      h('path', { d: 'M13.2 8a5.2 5.2 0 1 1-1.55-3.7' }),
      h('path', { d: 'M13.4 2.6v3.2h-3.2' }),
    )
    const chevronIcon = () => h(Svg, { size: 12 },
      h('path', { d: 'M6 3.5 10.5 8 6 12.5' }),
    )
    const closeIcon = () => h(Svg, { size: 14 },
      h('path', { d: 'M4 4l8 8M12 4l-8 8' }),
    )
    const alertIcon = () => h(Svg, { size: 14, style: { flex: 'none', marginTop: 1 } },
      h('circle', { cx: 8, cy: 8, r: 5.8 }),
      h('path', { d: 'M8 5.2v3.4M8 10.8v.1' }),
    )

    const STYLES = `
.bq-root { width: 100%; }
.bq-bar {
  display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box;
  min-height: 30px; padding: 4px 12px 4px 8px;
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.18));
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
  line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
  font-variant-numeric: tabular-nums;
}
.bq-summary {
  display: flex; align-items: center; gap: 7px; flex: 1 1 auto; min-width: 0;
  margin: 0; padding: 2px 6px; border: none; border-radius: 6px;
  background: transparent; color: inherit; font: inherit; line-height: inherit;
  text-align: left; white-space: nowrap; overflow: hidden; cursor: pointer;
}
.bq-summary:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1)); }
.bq-summary:hover .bq-name { color: var(--dsw-alias-label-primary, #1f2329); }
.bq-name { flex: none; font-weight: 500; color: var(--dsw-alias-label-secondary, #5f6672); }
.bq-sep { flex: none; color: var(--dsw-alias-separator-primary, rgba(128, 128, 128, 0.35)); }
.bq-pct { flex: none; color: var(--dsw-alias-label-secondary, #5f6672); }
.bq-pct[data-tone="warn"] { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, #b27000)); font-weight: 500; }
.bq-pct[data-tone="danger"] { color: var(--dsw-alias-state-error-primary, #cf3f3f); font-weight: 500; }
.bq-pct[data-tone="muted"] { color: var(--dsw-alias-label-tertiary, #8a8f98); }
.bq-meter {
  flex: none; width: 72px; height: 4px; border-radius: 999px; overflow: hidden;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 10%, transparent);
}
.bq-meter-fill {
  display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-state-business-primary, #4d6bfe);
  transition: width 0.3s ease;
}
.bq-meter-fill[data-tone="warn"] { background: var(--dsw-alias-state-warn-primary, #d98c0b); }
.bq-meter-fill[data-tone="danger"] { background: var(--dsw-alias-state-error-primary, #cf3f3f); }
.bq-nums { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--dsw-alias-label-secondary, #5f6672); }
.bq-reset { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.bq-stale { flex: none; color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, #b27000)); }
.bq-tail { display: flex; align-items: center; gap: 2px; flex: none; margin-left: auto; }
.bq-signin {
  flex: none; height: 22px; margin-right: 2px; padding: 0 9px; border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 38%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 8%, transparent);
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  font: inherit; font-size: 11.5px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: pointer;
}
.bq-signin:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 16%, transparent); }
.bq-signin:disabled { cursor: default; opacity: 0.6; }
.bq-updated {
  font-size: 11px; line-height: 16px; white-space: nowrap;
  color: var(--dsw-alias-label-secondary, #5f6672);
}
.bq-refresh {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 22px; height: 22px; padding: 0; border: none; border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-tertiary, #8a8f98); cursor: pointer;
}
.bq-refresh:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
  color: var(--dsw-alias-label-primary, #1f2329);
}
.bq-refresh:disabled { cursor: default; opacity: 0.75; }
.bq-refresh[data-busy="true"] svg { animation: bq-spin 0.9s linear infinite; }
.bq-summary:focus-visible, .bq-refresh:focus-visible, .bq-btn:focus-visible, .bq-iconbtn:focus-visible,
.bq-signin:focus-visible, .bq-login-link:focus-visible {
  outline: 1.5px solid var(--dsw-alias-state-business-primary, #4d6bfe); outline-offset: 1px;
}
@keyframes bq-spin { to { transform: rotate(360deg); } }

.bq-dialog {
  padding: 0; margin: auto; border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.24));
  border-radius: 14px; overflow: hidden;
  /* Fully opaque: --dsw-specific-menu is 64% alpha on Windows and leaks the chat underneath. */
  background-color: var(--dsw-alias-bg-layer-2, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
  box-shadow: var(--dsw-elevation-prominent, 0 18px 48px rgba(0, 0, 0, 0.22));
  width: min(420px, calc(100vw - 32px)); max-width: calc(100vw - 32px); max-height: calc(100vh - 48px);
  font-family: inherit; font-size: 13px; line-height: 1.55;
}
.bq-dialog::backdrop { background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.35)); }
.bq-panel { display: flex; flex-direction: column; max-height: calc(100vh - 48px); min-height: 0; }
.bq-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 14px 10px 20px; }
.bq-head-main { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.bq-title { font-size: 15px; font-weight: 600; letter-spacing: 0.01em; color: var(--dsw-alias-label-primary, #1f2329); }
.bq-badge {
  display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px;
  font-size: 11px; line-height: 1; white-space: nowrap;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 7%, transparent);
  color: var(--dsw-alias-label-secondary, #5f6672);
}
.bq-badge[data-tone="warn"] {
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, #b27000));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d98c0b) 13%, transparent);
}
.bq-badge[data-tone="danger"] {
  color: var(--dsw-alias-state-error-primary, #cf3f3f);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf3f3f) 12%, transparent);
}
.bq-iconbtn {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 26px; height: 26px; padding: 0; border: none; border-radius: 7px;
  background: transparent; color: var(--dsw-alias-label-tertiary, #8a8f98); cursor: pointer;
}
.bq-iconbtn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1)); color: var(--dsw-alias-label-primary, #1f2329); }
.bq-body { padding: 6px 20px 16px; overflow: auto; min-height: 0; }
.bq-alert {
  display: flex; gap: 8px; margin-bottom: 12px; padding: 9px 11px; border-radius: 9px;
  font-size: 12px; line-height: 1.5; word-break: break-word;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf3f3f) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf3f3f) 24%, transparent);
  color: var(--dsw-alias-label-primary, #1f2329);
}
.bq-alert-title { font-weight: 600; }
.bq-alert-detail { margin-top: 2px; color: var(--dsw-alias-label-secondary, #5f6672); }
.bq-alert-help { margin-top: 4px; color: var(--dsw-alias-label-primary, #1f2329); }
.bq-login-card {
  margin-bottom: 12px; padding: 10px 12px; border-radius: 10px;
  font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-primary, #1f2329);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 22%, transparent);
}
.bq-login-card[data-state="error"] {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf3f3f) 8%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #cf3f3f) 24%, transparent);
}
.bq-login-card[data-state="success"] {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 4%, transparent);
  border-color: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.18));
}
.bq-login-link-row { margin-top: 4px; }
.bq-login-link {
  font-weight: 500; color: var(--dsw-alias-state-business-primary, #4d6bfe);
  text-decoration: underline; text-underline-offset: 2px; border-radius: 3px;
}
.bq-hero {
  padding: 12px 14px 13px; border-radius: 12px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 4%, transparent);
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.18));
}
.bq-hero-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.bq-hero-label { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.bq-hero-value {
  font-size: 28px; font-weight: 600; line-height: 1.1; letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary, #1f2329); font-variant-numeric: tabular-nums;
}
.bq-progress {
  height: 6px; margin: 10px 0 8px; border-radius: 999px; overflow: hidden;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 10%, transparent);
}
.bq-progress-fill {
  display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-state-business-primary, #4d6bfe);
  transition: width 0.3s ease;
}
.bq-progress-fill[data-tone="warn"] { background: var(--dsw-alias-state-warn-primary, #d98c0b); }
.bq-progress-fill[data-tone="danger"] { background: var(--dsw-alias-state-error-primary, #cf3f3f); }
.bq-hero-nums { font-size: 12px; color: var(--dsw-alias-label-secondary, #5f6672); font-variant-numeric: tabular-nums; }
.bq-rows { margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; }
.bq-row {
  display: flex; align-items: baseline; justify-content: space-between; gap: 16px;
  padding: 7px 2px; font-size: 12.5px; line-height: 1.5;
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.18));
}
.bq-row:first-child { border-top: none; }
.bq-row dt { flex: none; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.bq-row dd { margin: 0; text-align: right; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary, #1f2329); font-variant-numeric: tabular-nums; }
.bq-note { margin-top: 10px; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.bq-state { padding: 22px 4px; text-align: center; font-size: 12.5px; color: var(--dsw-alias-label-tertiary, #8a8f98); }
.bq-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 20px 14px; border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.18));
}
.bq-foot-hint { flex: 1 1 auto; min-width: 0; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-secondary, #5f6672); }
.bq-foot-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; flex: none; }
.bq-btn {
  height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid transparent;
  font: inherit; font-size: 12px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: pointer;
}
.bq-btn-ghost {
  background: transparent; color: var(--dsw-alias-label-secondary, #5f6672);
  border-color: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.24));
}
.bq-btn-ghost:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1)); color: var(--dsw-alias-label-primary, #1f2329); }
.bq-btn-primary { background: var(--dsw-alias-state-business-primary, #4d6bfe); color: #ffffff; }
.bq-btn-primary:hover:not(:disabled) { filter: brightness(1.06); }
.bq-btn-primary:disabled { opacity: 0.6; cursor: default; }

@media (max-width: 760px) {
  .bq-sm-hide { display: none; }
  .bq-updated { display: none; }
  .bq-meter { width: 48px; }
}
@media (max-width: 420px) {
  .bq-foot { flex-direction: column; align-items: flex-start; }
  .bq-foot-actions { align-self: flex-end; }
}
@media (prefers-reduced-motion: reduce) {
  .bq-refresh[data-busy="true"] svg { animation: none; opacity: 0.55; }
  .bq-meter-fill, .bq-progress-fill { transition: none; }
}
`

    function QuotaBar(props) {
      const lang = detectLang()
      const t = makeTranslator(props, lang)
      const [data, setData] = useState(null)
      const [problem, setProblem] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [open, setOpen] = useState(false)
      const [login, setLogin] = useState(null)
      const [loginBusy, setLoginBusy] = useState(false)
      const dialogRef = useRef(null)
      const aliveRef = useRef(true)
      const seqRef = useRef(0)
      const appliedSeqRef = useRef(0)
      const loginRef = useRef(null)

      const applySnapshot = useCallback((snapshot) => {
        if (!snapshot || typeof snapshot !== 'object') return
        if (snapshot.ok === true) {
          setData(snapshot)
          setProblem(null)
        } else {
          setProblem(snapshot.error && typeof snapshot.error === 'object'
            ? snapshot.error
            : { code: 'unknown', message: typeof snapshot.message === 'string' ? snapshot.message : '' })
          if (snapshot.last && snapshot.last.ok === true) setData(snapshot.last)
        }
      }, [])

      const pull = useCallback(async (mode) => {
        const manual = mode === 'manual'
        const seq = ++seqRef.current
        if (manual) setBusy(true)
        try {
          const response = await fetch(manual ? REFRESH_URL : STATE_URL, {
            method: manual ? 'POST' : 'GET',
            cache: 'no-store',
          })
          let body = null
          try { body = await response.json() } catch { body = null }
          if (!aliveRef.current || seq < appliedSeqRef.current) return
          appliedSeqRef.current = seq
          if (body && typeof body === 'object' && typeof body.ok === 'boolean') {
            applySnapshot(body)
          } else {
            setProblem({ code: 'http', message: `HTTP ${response.status}` })
          }
        } catch (error) {
          if (!aliveRef.current || seq < appliedSeqRef.current) return
          appliedSeqRef.current = seq
          setProblem({ code: 'network', message: error instanceof Error ? error.message : String(error) })
        } finally {
          if (aliveRef.current) {
            setLoading(false)
            if (manual) setBusy(false)
          }
        }
      }, [applySnapshot])

      const startLogin = useCallback(async () => {
        setLoginBusy(true)
        try {
          const response = await fetch(LOGIN_URL, { method: 'POST', cache: 'no-store' })
          let body = null
          try { body = await response.json() } catch { body = null }
          if (!aliveRef.current) return
          const next = body && typeof body.status === 'string' ? body : { status: 'error', errorCode: 'login-failed', loginUrl: null }
          loginRef.current = next
          setLogin(next)
          if (next.status === 'success') void pull('manual')
        } catch {
          if (!aliveRef.current) return
          const failed = { status: 'error', errorCode: 'login-failed', loginUrl: null }
          loginRef.current = failed
          setLogin(failed)
        } finally {
          if (aliveRef.current) setLoginBusy(false)
        }
      }, [pull])

      const cancelLogin = useCallback(async () => {
        setLoginBusy(true)
        try {
          const response = await fetch(LOGIN_URL, { method: 'DELETE', cache: 'no-store' })
          let body = null
          try { body = await response.json() } catch { body = null }
          if (!aliveRef.current) return
          const next = body && typeof body.status === 'string' ? body : { status: 'idle', loginUrl: null }
          loginRef.current = next
          setLogin(next)
        } catch {
          // Keep the previous status if the cancel request itself failed.
        } finally {
          if (aliveRef.current) setLoginBusy(false)
        }
      }, [])

      useEffect(() => {
        aliveRef.current = true
        void pull('poll')
        const timer = setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void pull('poll')
        }, POLL_MS)
        const onVisibility = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') void pull('poll')
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
        return () => {
          aliveRef.current = false
          clearInterval(timer)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [pull])

      useEffect(() => {
        const active = !!login && login.status === 'waiting'
        if (!open && !active) return
        let stopped = false
        const tick = async () => {
          try {
            const response = await fetch(LOGIN_URL, { cache: 'no-store' })
            let body = null
            try { body = await response.json() } catch { body = null }
            if (stopped || !aliveRef.current || !body || typeof body.status !== 'string') return
            const previous = loginRef.current
            loginRef.current = body
            setLogin(body)
            if (body.status === 'success' && (!previous || previous.status !== 'success')) void pull('manual')
          } catch {
            // Transient polling failure: keep the current card and retry.
          }
        }
        void tick()
        const timer = active ? setInterval(() => { void tick() }, LOGIN_POLL_MS) : null
        return () => {
          stopped = true
          if (timer) clearInterval(timer)
        }
      }, [open, !!login && login.status === 'waiting', pull])

      useEffect(() => {
        const dialog = dialogRef.current
        if (!dialog) return
        if (open) {
          if (typeof dialog.showModal === 'function') {
            if (!dialog.open) { try { dialog.showModal() } catch { dialog.setAttribute('open', '') } }
          } else {
            dialog.setAttribute('open', '')
          }
        } else if (typeof dialog.close === 'function') {
          if (dialog.open) dialog.close()
        } else {
          dialog.removeAttribute('open')
        }
      }, [open])

      const usage = data && data.usage ? data.usage : null
      const plan = data && data.plan ? data.plan : null
      const addon = data && data.addon ? data.addon : null
      const stale = !!problem
      const needsLogin = !!problem && (problem.code === 'not-logged-in' || problem.code === 'auth')
      const waitingLogin = !!login && login.status === 'waiting'

      const percent = usage && Number.isFinite(usage.percent) ? usage.percent : null
      const clamped = clampPercent(percent)
      const tone = percent === null ? 'normal' : percent >= DANGER_PERCENT ? 'danger' : percent >= WARN_PERCENT ? 'warn' : 'normal'
      const usedText = usage ? fmtNumber(usage.used, lang) : ''
      const totalText = usage ? fmtNumber(usage.total, lang) : ''
      const remainingText = usage ? fmtNumber(usage.remaining, lang) : ''
      const percentText = percent === null ? '' : fmtPercent(percent)
      const resetShortText = usage ? shortReset(usage.resetAt, lang) : null
      const resetFullText = usage ? fullDateTime(usage.resetAt, lang) : null
      const updatedShortText = data ? clockTime(data.fetchedAt, lang) : null
      const updatedFullText = data ? fullDateTime(data.fetchedAt, lang) : null

      const statusKey = plan ? planStatusKey(plan.status) : null
      const statusText = plan ? (statusKey ? t(`plan.status.${statusKey}`) : (plan.status || t('common.unknown'))) : ''
      const statusTone = !statusKey ? 'normal' : statusKey === 'active' ? 'normal' : statusKey === 'expired' ? 'danger' : 'warn'
      const planBadge = plan ? [specLabel(plan.specCode), statusText].filter(Boolean).join(' · ') : ''

      const summaryAria = !usage
        ? `${t('bar.name')} — ${problem ? t('bar.unavailable') : t('bar.loading')}`
        : [
          t('bar.name'), planBadge,
          t('bar.used', { percent: percentText }),
          `${usedText} / ${totalText}`,
          resetShortText ? t('bar.reset', { date: resetShortText }) : '',
          stale ? t('bar.stale') : '',
        ].filter(Boolean).join(' · ')

      const tooltip = !usage
        ? (problem ? `${t('bar.name')} · ${t('bar.unavailable')}\n${problem.message || ''}` : `${t('bar.name')} · ${t('bar.loading')}`)
        : [
          `${t('bar.name')}${planBadge ? ` · ${planBadge}` : ''}`,
          `${t('bar.used', { percent: percentText })} · ${usedText} / ${totalText}`,
          resetFullText ? t('dialog.resetsAt') + ': ' + resetFullText : '',
          updatedFullText ? t('bar.updatedTitle', { time: updatedFullText }) : '',
          problem ? `${t('dialog.staleTitle')}${problem.message ? ` — ${problem.message}` : ''}` : '',
        ].filter(Boolean).join('\n')

      const periodText = plan && dayDate(plan.startAt, lang) && dayDate(plan.endAt, lang)
        ? `${dayDate(plan.startAt, lang)} – ${dayDate(plan.endAt, lang)}`
        : null
      const autoRenewText = plan ? (plan.autoRenew === true ? t('common.yes') : plan.autoRenew === false ? t('common.no') : t('common.unknown')) : ''
      const addonText = addon
        ? ((addon.remaining > 0 || addon.total > 0 || addon.activeCount > 0)
          ? t('dialog.addonValue', { remaining: fmtNumber(addon.remaining, lang), active: addon.activeCount })
          : t('dialog.addonNone'))
        : ''
      const warnings = data && Array.isArray(data.warnings) ? data.warnings : []

      const barContent = usage
        ? h(Fragment, null,
          h('span', { className: 'bq-sep', 'aria-hidden': true }, '·'),
          h('span', { className: 'bq-pct', 'data-tone': stale ? 'warn' : tone }, t('bar.used', { percent: percentText })),
          h('span', { className: 'bq-meter', 'aria-hidden': true },
            h('span', {
              className: 'bq-meter-fill', 'data-tone': tone,
              style: { width: `${clamped}%`, minWidth: clamped > 0 ? 2 : 0 },
            })),
          h('span', { className: 'bq-nums' }, t('bar.of', { used: usedText, total: totalText })),
          resetShortText
            ? h(Fragment, null,
              h('span', { className: 'bq-sep bq-sm-hide', 'aria-hidden': true }, '·'),
              h('span', { className: 'bq-reset bq-sm-hide' }, t('bar.reset', { date: resetShortText })))
            : null,
          stale
            ? h(Fragment, null,
              h('span', { className: 'bq-sep bq-sm-hide', 'aria-hidden': true }, '·'),
              h('span', { className: 'bq-stale' }, t('bar.stale')))
            : null,
        )
        : h(Fragment, null,
          h('span', { className: 'bq-sep', 'aria-hidden': true }, '·'),
          h('span', { className: 'bq-pct', 'data-tone': problem ? 'danger' : 'muted' }, problem ? t('bar.unavailable') : t('bar.loading')),
        )

      const alertBlock = problem ? h('div', { className: 'bq-alert', role: 'alert' },
        alertIcon(),
        h('div', { style: { minWidth: 0 } },
          h('div', { className: 'bq-alert-title' }, usage ? t('dialog.staleTitle') : t('dialog.errorTitle')),
          problem.message ? h('div', { className: 'bq-alert-detail' }, problem.message) : null,
          h('div', { className: 'bq-alert-help' }, t(helpKeyFor(problem.code))),
        ),
      ) : null

      const showLoginSuccess = !!login && login.status === 'success' && busy
      const showLoginError = !!login && login.status === 'error'
      const showLoginCard = waitingLogin || showLoginSuccess || showLoginError
      const loginCardState = waitingLogin ? 'waiting' : showLoginSuccess ? 'success' : 'error'
      const loginHref = login && typeof login.loginUrl === 'string' && /^https:\/\//.test(login.loginUrl) ? login.loginUrl : null
      const loginErrorText = login && login.errorCode === 'login-timeout'
        ? t('login.timeout')
        : login && login.errorCode === 'cli-unavailable'
          ? t('login.unavailable')
          : t('login.failed')
      const loginCard = showLoginCard ? h('div', { className: 'bq-login-card', 'data-state': loginCardState, 'data-bailian-quota': 'login', role: showLoginError ? 'alert' : 'status' },
        h('div', null,
          waitingLogin
            ? (loginHref ? t('login.waiting') : t('login.waitingNoUrl'))
            : showLoginSuccess ? t('login.success') : loginErrorText),
        waitingLogin && loginHref
          ? h('div', { className: 'bq-login-link-row' },
            h('a', { className: 'bq-login-link', href: loginHref, target: '_blank', rel: 'noopener noreferrer' }, t('login.openManual')))
          : null,
      ) : null

      const dialogBody = data ? h(Fragment, null,
        h('section', { className: 'bq-hero' },
          h('div', { className: 'bq-hero-top' },
            h('span', { className: 'bq-hero-label' }, t('dialog.used')),
            h('span', { className: 'bq-hero-value', 'data-tone': tone }, percentText),
          ),
          h('div', {
            className: 'bq-progress', role: 'progressbar', 'aria-label': t('dialog.used'),
            'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(clamped),
            'aria-valuetext': percentText,
          }, h('span', {
            className: 'bq-progress-fill', 'data-tone': tone,
            style: { width: `${clamped}%`, minWidth: clamped > 0 ? 2 : 0 },
          })),
          h('div', { className: 'bq-hero-nums' }, t('dialog.usedOf', { used: usedText, total: totalText })),
        ),
        h('dl', { className: 'bq-rows' },
          h('div', { className: 'bq-row' }, h('dt', null, t('dialog.remaining')), h('dd', null, remainingText)),
          resetFullText ? h('div', { className: 'bq-row' }, h('dt', null, t('dialog.resetsAt')), h('dd', null, resetFullText)) : null,
          periodText ? h('div', { className: 'bq-row' }, h('dt', null, t('dialog.period')), h('dd', null, periodText)) : null,
          plan ? h('div', { className: 'bq-row' }, h('dt', null, t('dialog.autoRenew')), h('dd', null, autoRenewText)) : null,
          addon ? h('div', { className: 'bq-row' }, h('dt', null, t('dialog.addon')), h('dd', null, addonText)) : null,
          updatedFullText ? h('div', { className: 'bq-row' }, h('dt', null, t('dialog.updatedAt')), h('dd', null, updatedFullText)) : null,
        ),
        warnings.length > 0 ? h('div', { className: 'bq-note' }, t('dialog.partial')) : null,
      ) : h('div', { className: 'bq-state' }, loading ? t('dialog.loading') : t('dialog.noDataError'))

      return h(Fragment, null,
        h('style', { 'data-bailian-quota': 'styles' }, STYLES),
        h('div', { className: 'bq-root', 'data-bailian-quota': 'root' },
          h('div', { className: 'bq-bar', 'data-bailian-quota': 'bar', 'data-tone': tone, 'data-stale': stale ? 'true' : 'false', 'data-loading': loading ? 'true' : 'false' },
            h('button', {
              type: 'button', className: 'bq-summary', title: tooltip, 'aria-label': summaryAria,
              'aria-haspopup': 'dialog', 'aria-expanded': open,
              onClick: () => setOpen(true),
            },
              h('span', { className: 'bq-name' }, t('bar.name')),
              barContent,
            ),
            h('div', { className: 'bq-tail' },
              needsLogin && !waitingLogin
                ? h('button', {
                  type: 'button', className: 'bq-signin', disabled: loginBusy || busy,
                  title: t('login.action'),
                  onClick: () => { setOpen(true); void startLogin() },
                }, t('login.cta'))
                : null,
              updatedShortText
                ? h('span', { className: 'bq-updated', title: updatedFullText ? t('bar.updatedTitle', { time: updatedFullText }) : '' }, t('bar.updated', { time: updatedShortText }))
                : null,
              h('button', {
                type: 'button', className: 'bq-refresh', 'data-busy': busy ? 'true' : 'false',
                'aria-label': t('bar.refresh'), title: t('bar.refresh'), disabled: busy,
                onClick: () => { void pull('manual') },
              }, refreshIcon()),
            ),
          ),
          h('dialog', {
            ref: dialogRef, className: 'bq-dialog', 'aria-label': t('dialog.title'),
            onClose: () => setOpen(false),
            onClick: (event) => { if (event.target === event.currentTarget) setOpen(false) },
          },
            h('div', { className: 'bq-panel' },
              h('header', { className: 'bq-head' },
                h('div', { className: 'bq-head-main' },
                  h('span', { className: 'bq-title' }, t('dialog.title')),
                  planBadge ? h('span', { className: 'bq-badge', 'data-tone': statusTone }, planBadge) : null,
                ),
                h('button', { type: 'button', className: 'bq-iconbtn', 'aria-label': t('dialog.close'), title: t('dialog.close'), onClick: () => setOpen(false) }, closeIcon()),
              ),
              h('div', { className: 'bq-body' },
                loginCard,
                alertBlock,
                dialogBody,
              ),
              h('footer', { className: 'bq-foot' },
                h('span', { className: 'bq-foot-hint' }, t('dialog.sourceHint')),
                h('div', { className: 'bq-foot-actions' },
                  h('button', { type: 'button', className: 'bq-btn bq-btn-ghost', onClick: () => setOpen(false) }, t('dialog.close')),
                  waitingLogin
                    ? h('button', { type: 'button', className: 'bq-btn bq-btn-ghost', disabled: loginBusy, onClick: () => { void cancelLogin() } }, t('login.cancel'))
                    : null,
                  !waitingLogin && needsLogin
                    ? h('button', { type: 'button', className: 'bq-btn bq-btn-primary', disabled: loginBusy || busy, onClick: () => { void startLogin() } }, login && login.status === 'error' ? t('login.retry') : t('login.action'))
                    : null,
                  h('button', { type: 'button', className: `bq-btn ${needsLogin ? 'bq-btn-ghost' : 'bq-btn-primary'}`, disabled: busy || waitingLogin, onClick: () => { void pull('manual') } }, busy ? t('dialog.refreshing') : t('dialog.refresh')),
                ),
              ),
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('bailianQuota', { en: EN, zh: ZH }), 'bailian-quota: dictionaries')
        ctx.slots.inject('shell.bottom', () => ctx.slots.register({
          name: 'shell.bottom',
          locale: 'bailianQuota',
        }, QuotaBar))
      },
    }
  },
})

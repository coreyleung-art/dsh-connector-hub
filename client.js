/**
 * Connector Hub — Client half（三库中枢）· V3 视觉重构。
 *
 * 设计原则（见 docs/connector-hub/UX-SKILL.md V3）：
 *  - 结构化优先：统计块 / 表格行 / 键值对，不堆段落；
 *  - 每张卡最多 1 行说明，长文案进 title 或折叠；
 *  - 一屏一个视觉焦点：先看数字，再看行，再看操作；
 *  - 图标化操作：复制 / 打开 / 配置 用图标 + aria-label，不再一行排 5 个文字按钮。
 */
window.__ModuleLoader__.load({
  id: 'dsh-connector-hub',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const NS = 'connectorHub'
    const PANEL_ID = 'connector-hub'
    const BASE = '/connector-hub'

    const C = {
      bg: 'var(--dsw-alias-bg-base, #ffffff)',
      layer: 'var(--dsw-alias-bg-layer-1, #f7f7f8)',
      layer2: 'var(--dsw-alias-bg-layer-2, #ffffff)',
      border: 'var(--dsw-alias-border-l1, rgba(0,0,0,0.08))',
      border2: 'var(--dsw-alias-border-l2, rgba(0,0,0,0.16))',
      text: 'var(--dsw-alias-label-primary, #1a1a1a)',
      text2: 'var(--dsw-alias-label-secondary, #6b6b6b)',
      brand: 'var(--dsw-alias-brand-primary, #4d6bfe)',
      ok: 'var(--dsw-alias-state-success-primary, #17a673)',
      warn: 'var(--dsw-alias-state-warn-primary, #b7791f)',
      idle: 'var(--dsw-alias-state-idle-primary, #8a8a8a)',
      err: 'var(--dsw-alias-state-error-primary, #d64545)',
    }

    // 表面阶梯（surface ladder）：层级靠表面与 hairline，不靠阴影。
    function tint(base, color, pct) {
      return 'color-mix(in srgb, ' + color + ' ' + String(pct) + '%, ' + base + ')'
    }
    const S = {
      canvas: C.bg,
      panel: C.layer,
      row: C.layer2,
      hover: tint(C.layer2, C.brand, 7),
      accentSoft: tint(C.layer, C.brand, 12),
      okSoft: tint(C.layer, C.ok, 14),
      warnSoft: tint(C.layer, C.warn, 16),
      errSoft: tint(C.layer, C.err, 12),
      hairline: C.border,
    }
    const T = { fast: '120ms', mid: '160ms', ease: 'cubic-bezier(.2,.7,.3,1)' }
    const EXPERT_CATEGORY_CHIPS = [
      { id: 'all', label: '全部' },
      { id: 'engineering', label: '工程' },
      { id: 'data', label: '数据与 AI' },
      { id: 'product', label: '产品与增长' },
      { id: 'design', label: '设计与体验' },
      { id: 'quality', label: '质量与运维' },
      { id: 'writing', label: '写作与沟通' },
      { id: 'team', label: '团队协作' },
      { id: 'community', label: '社区精选' },
    ]

    /** 英文原名 + 中文说明（有中文时）。 */
    function withZh(value, label) {
      const name = String(value || '')
      const text = String(label || '').trim()
      return text === '' ? name : name + '（' + text + '）'
    }

    function transportZh(value) {
      return { stdio: 'stdio（标准输入输出）', 'streamable-http': 'HTTP（流式）', http: 'HTTP' }[String(value || '')] || String(value || '')
    }

    const MONO = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace'

    const AUTH_PAGES = {
      github: { url: 'https://github.com/settings/tokens', key: 'Alt+1' },
      gitee: { url: 'https://gitee.com/profile/personal_access_tokens', key: 'Alt+2' },
      tailscale: { url: 'https://login.tailscale.com/admin/settings/keys', key: 'Alt+3' },
      dropbox: { url: 'https://www.dropbox.com/developers/apps', key: 'Alt+4' },
      baidu: { url: 'https://pan.baidu.com/union/', key: 'Alt+5' },
    }

    const PROVIDER_ORDER = ['github', 'gitee', 'tailscale', 'dropbox', 'baidu']
    const CLI_CATEGORY_ORDER = ['collab', 'vcs', 'cloud', 'cloud-product', 'deploy', 'devops', 'storage', 'other']
    const CLI_CATEGORY_LABELS = { collab: '协作办公', vcs: '版本控制', cloud: '云平台 CLI', 'cloud-product': '云产品 / Serverless CLI', deploy: '部署平台', devops: '基础设施', storage: '存储与同步', other: '其它' }
    const PROVIDER_GLYPH = { github: '⌥', gitee: 'Ⓖ', tailscale: '⌁', dropbox: '▣', baidu: '☁' }
    const TABS = [
      { id: 'connectors', label: '连接器' },
      { id: 'experts', label: '专家' },
      { id: 'skills', label: '技能' },
      { id: 'channels', label: '通道' },
      { id: 'env', label: '凭据 / 环境' },
      { id: 'vendors', label: '云厂商' },
      { id: 'products', label: '产品' },
      { id: 'deps', label: '依赖' },
      { id: 'office', label: '办公管理' },
      { id: 'ops', label: '运维' },
    ]

    const TEMPLATE = {
      GITHUB_TOKEN: '',
      GITEE_TOKEN: '',
      TAILSCALE_API_KEY: '',
      TAILSCALE_TAILNET: '',
      DROPBOX_ACCESS_TOKEN: '',
    }

    const SOURCE_LABELS = {
      bundled: '内置', project: '项目', 'project-dsh': '项目', 'project-agents': '项目',
      'user-dsh': '用户', 'user-agents': '用户', runtime: '运行时', custom: '自定义',
    }

    // ------------------------------------------------------------- helpers

    function badgeOf(provider) {
      if (provider && provider.configured === true) return { text: '已配置', color: C.ok }
      if (provider && provider.mode === 'anonymous') return { text: '匿名（只读）', color: C.warn }
      return { text: '未填写令牌', color: C.idle }
    }

    function shortTime(iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }

    async function copyText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch (error) { /* fall through */ }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const done = document.execCommand('copy')
        document.body.removeChild(area)
        return done
      } catch (error) {
        return false
      }
    }

    function openUrl(url) {
      if (typeof url !== 'string' || url === '') return Promise.resolve(false)
      let opened = null
      try {
        opened = window.open(url, '_blank', 'noopener,noreferrer')
      } catch (error) { opened = null }
      if (opened !== null && opened !== undefined) return Promise.resolve(true)
      return copyText(url)
    }

    function openAuthPage(providerId) {
      const page = AUTH_PAGES[providerId]
      return page === undefined ? Promise.resolve(false) : openUrl(page.url)
    }

    // --------------------------------------------------------------- icons

    const PATHS = {
      copy: 'M4 4h8v8H4zM8 8h8v8H8z',
      open: 'M7 5h8v8M15 5L7 13',
      plus: 'M8 3v10M3 8h10',
      check: 'M3 8l3.5 3.5L13 5',
      trash: 'M3 4h10M6 4V2h4v2M5 4l.6 9h4.8L11 4',
      gear: 'M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14',
      user: 'M8 3.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM3 14c.6-2.6 2.4-4 5-4s4.4 1.4 5 4',
      book: 'M3 3h4.5A2.5 2.5 0 0110 5.5V14a2 2 0 00-2-2H3zM13 3H9.5A2.5 2.5 0 007 5.5',
      terminal: 'M3 4h10v8H3zM5 7l2 1.6-2 1.6M9 10h2',
      plug: 'M6 3v3M10 3v3M4 6h8v2a4 4 0 01-8 0zM8 12v2',
      refresh: 'M13 4a5.5 5.5 0 11-3.8 9.4M13 4v3h-3',
      eye: 'M1.8 8s2.3-3.8 6.2-3.8S14.2 8 14.2 8s-2.3 3.8-6.2 3.8S1.8 8 1.8 8zM8 6.2a1.8 1.8 0 100 3.6 1.8 1.8 0 000-3.6',
      eyeOff: 'M2.5 2.5l11 11M6.3 6.4A6 6 0 011.8 8s2.3 3.8 6.2 3.8c1.1 0 2-.2 2.8-.6M13.6 10.9c.4-.5.6-.9.6-.9s-2.3-3.8-6.2-3.8',
      chevron: 'M6 5l3 3-3 3',
      link: 'M6 10a3 3 0 004.2.2l1.8-1.8a3 3 0 00-4.2-4.2M10 6a3 3 0 00-4.2-.2L4 7.6a3 3 0 004.2 4.2',
    }

    function Icon(props) {
      const size = props.size || 13
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', style: { flex: '0 0 auto' },
      }, h('path', { d: PATHS[props.name] || PATHS.link }))
    }

    function Glyph(props) {
      return h('span', {
        style: {
          width: 22, height: 22, borderRadius: 6, flex: '0 0 auto',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          background: C.layer, border: '1px solid ' + C.border,
          fontSize: 12, color: props.color || C.text2, fontFamily: MONO,
        },
      }, String(props.text || '·'))
    }

    // ------------------------------------------------------------ controls

    function Button(props) {
      const [hover, setHover] = useState(false)
      const [focused, setFocused] = useState(false)
      const disabled = props.disabled === true
      const variant = props.variant || 'secondary'
      const iconOnly = props.iconOnly === true
      const base = {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5,
        padding: iconOnly ? '5px' : (props.size === 'xs' ? '3px 8px' : '5px 10px'),
        width: iconOnly ? 26 : 'auto', height: 26,
        borderRadius: 7,
        border: '1px solid ' + (variant === 'primary' ? C.brand : C.border2),
        font: 'inherit', fontSize: props.size === 'xs' ? 11.5 : 12.5, lineHeight: '16px',
        cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
        outline: focused ? '2px solid ' + C.brand : 'none', outlineOffset: 2,
        whiteSpace: 'nowrap', transition: 'background 120ms ease',
      }
      let skin
      if (variant === 'primary') {
        skin = { background: C.brand, color: '#fff' }
        if (hover && !disabled) skin = { background: C.brand, color: '#fff', filter: 'brightness(1.08)' }
      } else if (variant === 'ghost') {
        skin = { background: 'transparent', borderColor: 'transparent', color: props.tone === 'danger' ? C.err : C.text2 }
        if (hover && !disabled) skin = { background: C.layer, borderColor: C.border, color: props.tone === 'danger' ? C.err : C.text }
      } else if (props.tone === 'danger') {
        skin = { background: C.layer2, color: C.err, borderColor: C.border }
        if (hover && !disabled) skin = { background: C.layer, color: C.err, borderColor: C.err }
      } else {
        skin = { background: C.layer2, color: C.text }
        if (hover && !disabled) skin = { background: C.layer, color: C.text }
      }
      return h('button', {
        type: 'button', onClick: disabled ? undefined : props.onClick,
        title: props.title || undefined, 'aria-label': props.ariaLabel || props.title || undefined,
        disabled: disabled,
        onMouseEnter: function () { setHover(true) },
        onMouseLeave: function () { setHover(false) },
        onFocus: function () { setFocused(true) },
        onBlur: function () { setFocused(false) },
        style: Object.assign({}, base, skin),
      }, props.icon !== undefined ? h(Icon, { name: props.icon }) : null, props.children)
    }

    function Chip(props) {
      const color = props.color || C.idle
      return h('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, lineHeight: '17px',
          padding: '0 6px', borderRadius: 999, color: color,
          background: C.layer, border: '1px solid ' + C.border, flex: '0 0 auto',
        },
      }, [h('span', { key: 'd', style: { width: 5, height: 5, borderRadius: 999, background: color } }), h('span', { key: 't' }, String(props.text || ''))])
    }

    function useHover() {
      const [hover, setHover] = useState(false)
      return [hover, { onMouseEnter: function () { setHover(true) }, onMouseLeave: function () { setHover(false) } }]
    }

    function Tile(props) {
      return h('div', {
        style: {
          border: '1px solid ' + S.hairline, borderRadius: 14, background: props.bg || S.panel,
          padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0,
        },
      }, [
        h('div', { key: 'v', style: { fontSize: 21, fontWeight: 600, fontFamily: MONO, letterSpacing: '-0.4px', fontVariantNumeric: 'tabular-nums', color: props.tone || C.text, lineHeight: '25px' } }, String(props.value)),
        h('div', { key: 'l', style: { fontSize: 10.5, color: C.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, String(props.label)),
        h('div', { key: 'h', style: { fontSize: 9.5, color: C.text2, opacity: 0.75, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, String(props.hint || '')),
      ])
    }

    function SectionTitle(props) {
      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, margin: '16px 0 8px',
          paddingBottom: 6, borderBottom: '1px solid ' + C.border,
        },
      }, [
        h('span', { key: 't', style: { fontSize: 12.5, fontWeight: 600, color: C.text } }, props.title),
        typeof props.count === 'number' ? h('span', {
          key: 'c', style: { fontSize: 10.5, color: C.text2, background: C.layer, border: '1px solid ' + C.border, borderRadius: 999, padding: '0 6px' },
        }, String(props.count)) : null,
        h('span', { key: 's', style: { flex: '1 1 auto' } }),
        props.extra === undefined ? null : props.extra,
      ])
    }

    function SearchBox(props) {
      return h('input', {
        type: 'search', value: props.value, placeholder: props.placeholder,
        'aria-label': props.placeholder, onChange: function (event) { props.onChange(event.target.value) },
        style: {
          width: '100%', boxSizing: 'border-box', padding: '5px 9px', fontSize: 12,
          border: '1px solid ' + C.border2, borderRadius: 7, background: C.layer2, color: C.text, outline: 'none',
        },
      })
    }

    function EmptyState(props) {
      return h('div', {
        style: {
          border: '1px dashed ' + C.border2, borderRadius: 10, padding: '16px 14px',
          display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: C.text2,
        },
      }, [
        h(Icon, { key: 'i', name: props.icon || 'plug', size: 15 }),
        h('span', { key: 't', style: { flex: '1 1 auto' } }, props.text),
        props.actionLabel === undefined ? null : h(Button, { key: 'a', size: 'xs', onClick: props.onAction }, props.actionLabel),
      ])
    }

    // ---------------------------------------------------------- key editor

    function KeyRow(props) {
      const [value, setValue] = useState('')
      const [visible, setVisible] = useState(false)
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')
      const [confirming, setConfirming] = useState(false)
      const timer = useRef(null)
      const secretKey = String(props.secretKey || '')
      const present = props.present === true

      useEffect(function () {
        return function () { if (timer.current !== null) clearTimeout(timer.current) }
      }, [])

      function flash(text) {
        setMessage(text)
        if (timer.current !== null) clearTimeout(timer.current)
        timer.current = setTimeout(function () { setMessage('') }, 4000)
      }

      function submit(next, okText) {
        setBusy(true); setConfirming(false); setMessage('')
        fetch(BASE + '/credentials', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ key: secretKey, value: next }),
        }).then(function (response) {
          return response.json().then(function (body) {
            if (!response.ok || !body || body.ok === false) throw new Error((body && body.error) || ('HTTP ' + String(response.status)))
            return body
          })
        }).then(function () {
          setValue(''); flash(okText)
          if (typeof props.onSaved === 'function') props.onSaved()
        }).catch(function (cause) {
          flash('失败：' + (cause && cause.message ? cause.message : '未知错误'))
        }).then(function () { setBusy(false) })
      }

      function clear() {
        if (!confirming) {
          setConfirming(true); flash('再点一次确认清除')
          if (timer.current !== null) clearTimeout(timer.current)
          timer.current = setTimeout(function () { setConfirming(false) }, 4000)
          return
        }
        submit('', '已清除')
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3 } }, [
        h('div', { key: 'row', style: { display: 'flex', alignItems: 'center', gap: 5 } }, [
          h('code', { key: 'k', title: withZh(secretKey, props.label), style: { fontSize: 10.5, color: present ? C.text : C.text2, width: 148, flex: '0 0 auto', fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(secretKey)),
          props.label ? h('span', { key: 'zh', title: withZh(secretKey, props.label), style: { fontSize: 10, color: C.text2, maxWidth: 110, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(props.label)) : null,
          h('div', { key: 'f', style: { position: 'relative', flex: '1 1 120px', display: 'flex' } }, [
            h('input', {
              key: 'i', type: visible ? 'text' : 'password', value: value,
              spellCheck: false, autoComplete: 'off', 'aria-label': secretKey,
              placeholder: present ? '已保存（不回显）' : '粘贴令牌',
              onChange: function (event) { setValue(event.target.value); setMessage('') },
              onKeyDown: function (event) {
                if (event.key === 'Enter' && value.trim() !== '') submit(value, '已保存')
                if (event.key === 'Escape') setConfirming(false)
              },
              style: { width: '100%', padding: '4px 24px 4px 7px', fontSize: 11.5, fontFamily: MONO, border: '1px solid ' + C.border2, borderRadius: 6, background: C.layer2, color: C.text, outline: 'none', boxSizing: 'border-box' },
            }),
            h('button', {
              key: 'eye', type: 'button', 'aria-label': visible ? '隐藏' : '显示', title: visible ? '隐藏' : '显示',
              onClick: function () { setVisible(!visible) },
              style: { position: 'absolute', right: 1, top: 1, bottom: 1, width: 22, border: 'none', background: 'transparent', color: C.text2, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
            }, h(Icon, { name: visible ? 'eyeOff' : 'eye', size: 12 })),
          ]),
          h(Button, { key: 's', variant: 'primary', size: 'xs', onClick: function () { submit(value, '已保存') }, disabled: busy || value.trim() === '' }, busy ? '保存中' : '保存'),
          present ? h(Button, { key: 'c', variant: 'ghost', size: 'xs', tone: 'danger', onClick: clear, disabled: busy }, confirming ? '确认清除' : '清除') : null,
        ]),
        message === '' ? null : h('div', { key: 'm', role: 'status', style: { fontSize: 11, color: message.indexOf('失败') === 0 ? C.err : (confirming ? C.warn : C.ok), paddingLeft: 2 } }, message),
      ])
    }

    // -------------------------------------------------------------- rows

    function ProviderCard(props) {
      const provider = props.provider || {}
      const auth = AUTH_PAGES[provider.id]
      const required = Array.isArray(provider.requiredSecrets) ? provider.requiredSecrets : []
      const tools = Array.isArray(provider.tools) ? provider.tools : []
      const [open, setOpen] = useState(false)
      const [hover, hoverProps] = useHover()
      const [probe, setProbe] = useState(null)
      const [testing, setTesting] = useState(false)
      const presentCount = required.filter(function (item) { return item && item.present === true }).length
      const missing = required
        .filter(function (item) { return !(item && item.present === true) })
        .map(function (item) { return { key: String(item && item.key ? item.key : ''), label: String(item && item.label ? item.label : '') } })
        .filter(function (item) { return item.key !== '' })
      const badge = provider.configured === true
        ? { text: '已配置', color: C.ok }
        : (presentCount > 0 ? { text: '还差 ' + String(missing.length) + ' 项', color: C.warn } : badgeOf(provider))
      function testProvider() {
        if (testing === true) return
        setTesting(true); setProbe(null)
        fetch(BASE + '/providers/test', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: provider.id, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { setProbe(body || { ok: false, error: '空响应' }) })
          .catch(function () { setProbe({ ok: false, error: '测试请求失败' }) })
          .then(function () { setTesting(false) })
      }
      return h('div', Object.assign({
        style: {
          border: '1px solid ' + S.hairline, borderRadius: 12, background: S.panel, padding: '10px 12px',
          display: 'flex', flexDirection: 'column', gap: 8,
          boxShadow: hover ? '0 1px 2px rgba(0,0,0,0.04)' : 'none', transition: 'background ' + T.fast + ' ' + T.ease + ', box-shadow ' + T.fast + ' ' + T.ease,
        },
      }, hoverProps), [
        h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
          h(Glyph, { key: 'g', text: PROVIDER_GLYPH[provider.id] || '·', color: badge.color }),
          h('span', { key: 'n', style: { fontSize: 13, fontWeight: 600, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(provider.title || provider.id || '')),
          h(Chip, { key: 'b', text: badge.text, color: badge.color }),
        ]),
        h('div', { key: 'kv', style: { display: 'flex', gap: 12, fontSize: 11, color: C.text2 } }, [
          h('span', { key: 'k' }, '密钥 ' + String(presentCount) + '/' + String(required.length)),
          h('span', { key: 't' }, String(tools.length) + ' 工具'),
          auth === undefined ? null : h('span', { key: 'a', style: { fontFamily: MONO } }, auth.key),
        ]),
        missing.length === 0 ? null : h('div', {
          key: 'miss',
          role: 'note',
          title: '点击展开配置：' + missing.map(function (item) { return withZh(item.key, item.label) }).join(' · '),
          onClick: function () { setOpen(true) },
          style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.5, lineHeight: '15px', color: C.warn, cursor: 'pointer', fontFamily: MONO },
        }, [h(Icon, { key: 'i', name: 'plus', size: 11 }), h('span', { key: 't' }, '缺少 ' + missing.map(function (item) { return withZh(item.key, item.label) }).join(' · '))]),
        probe === null ? null : h('div', {
          key: 'probe', role: 'status',
          title: String(probe.error || ''),
          style: { fontSize: 10.5, color: probe.ok ? C.ok : C.err, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, probe.ok === true
          ? '连接成功 · ' + String(probe.identity || '已认证') + ' · ' + String(probe.latency_ms || 0) + 'ms'
          : '连接失败：' + String(probe.error || '未知原因')),
        h('div', { key: 'act', style: { display: 'flex', gap: 6, alignItems: 'center' } }, [
          h(Button, { key: 'test', size: 'xs', disabled: testing, onClick: testProvider }, testing ? '测试中' : '测试'),
          auth === undefined ? null : h(Button, { key: 'open', size: 'xs', icon: 'open', title: '打开授权页（' + auth.key + '）', onClick: function () { openAuthPage(provider.id) } }, '授权页'),
          h(Button, { key: 'cfg', size: 'xs', icon: 'gear', title: '配置 / 修改密钥', onClick: function () { setOpen(!open) } }, open ? '收起' : '配置'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
        ]),
        open ? h('div', { key: 'panel', style: { display: 'flex', flexDirection: 'column', gap: 7, paddingTop: 7, borderTop: '1px solid ' + C.border } },
          required.map(function (item) {
            const key = item && typeof item.key === 'string' ? item.key : ''
            return h(KeyRow, { key: key, secretKey: key, label: item && item.label ? String(item.label) : '', present: Boolean(item && item.present === true), onSaved: props.onSaved })
          })) : null,
      ])
    }

    function McpRow(props) {
      const row = props.row || {}
      const [hover, hoverProps] = useHover()
      const expanded = props.open === true
      const result = props.result
      const active = row.enabled !== false
      const stateText = row.fiberPhase === 'active' ? '运行中' : (row.fiberPhase === 'failed' ? '失败' : (row.enabled === false ? '待启用' : '未激活'))
      const transportShort = { stdio: 'stdio·标准', 'streamable-http': 'HTTP·流式' }[String(row.transport || '')] || String(row.transport || '—')
      const envKeys = Array.isArray(row.envKeys) ? row.envKeys : []
      const commandText = row.command ? [row.command].concat(Array.isArray(row.args) ? row.args : []).join(' ') : ('url: ' + String(row.urlHost || ''))
      return h('div', { style: { borderBottom: '1px solid ' + S.hairline } }, [
        h('div', Object.assign({
          key: 'row',
          style: {
            display: 'grid', gridTemplateColumns: '14px 230px 88px 58px minmax(0,1fr) auto',
            alignItems: 'center', gap: 8, padding: '7px 10px', fontSize: 12,
            background: hover ? S.hover : 'transparent', transition: 'background ' + T.fast + ' ' + T.ease,
          },
        }, hoverProps), [
          h('span', {
            key: 'chev', role: 'button', tabIndex: 0, 'aria-label': expanded ? '收起详情' : '展开详情',
            onClick: function () { if (typeof props.onOpen === 'function') props.onOpen(row) },
            style: { cursor: 'pointer', color: C.text2, fontSize: 10, width: 10 },
          }, expanded ? '▾' : '▸'),
          h('div', { key: 'n', style: { display: 'flex', alignItems: 'baseline', gap: 4, minWidth: 0 } }, [
            h('code', { key: 'c', style: { fontFamily: MONO, fontSize: 12, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(row.serverName || row.rowId || '')),
            row.name_zh ? h('span', { key: 'z', title: withZh(row.serverName, row.name_zh), style: { fontSize: 10.5, color: C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '（' + String(row.name_zh) + '）') : null,
          ]),
          h('span', { key: 't', title: transportZh(row.transport), style: { fontSize: 11, color: C.text2, whiteSpace: 'nowrap' } }, transportShort),
          h('span', { key: 's', style: { fontSize: 11, color: row.fiberPhase === 'failed' ? C.err : (active ? C.ok : C.warn) } }, stateText),
          h('span', { key: 'g', title: String(row.target || ''), style: { fontSize: 11, color: C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(row.target || '—')),
          h('div', { key: 'act', style: { display: 'flex', gap: 4, alignItems: 'center' } }, [
            h(Button, { key: 'test', size: 'xs', disabled: props.busy === true, onClick: function () { if (typeof props.onTest === 'function') props.onTest(row) } }, props.busy === true ? '测试中' : '测试'),
            h(Button, { key: 'toggle', size: 'xs', onClick: function () { if (typeof props.onToggle === 'function') props.onToggle(row) } }, active ? '停用' : '启用'),
            h(Button, { key: 'copy', size: 'xs', iconOnly: true, icon: 'copy', title: '复制行 id', onClick: function () { copyText(String(row.rowId || '')).then(function (done) { if (done && typeof props.onCopied === 'function') props.onCopied('MCP 行 id 已复制') }) } }),
          ]),
        ]),
        expanded ? h('div', { key: 'detail', style: { padding: '6px 10px 9px 32px', background: S.panel, borderTop: '1px solid ' + S.hairline, display: 'flex', flexDirection: 'column', gap: 5 } }, [
          h('div', { key: 'cmd', style: { fontFamily: MONO, fontSize: 10.5, color: C.text2, wordBreak: 'break-all' } }, commandText || '（未配置 command / url）'),
          envKeys.length === 0 ? null : h('div', { key: 'env', style: { fontFamily: MONO, fontSize: 10.5, color: C.text2 } }, '环境变量：' + envKeys.join(' · ')),
          row.hasHeaders ? h('div', { key: 'hdr', style: { fontSize: 10.5, color: C.text2 } }, '已配置 HTTP 请求头（值不回显）') : null,
          result === undefined ? null : result.pending === true
            ? h('div', { key: 'r', style: { fontSize: 10.5, color: C.text2 } }, '正在连接…')
            : (result.ok === true
              ? h('div', { key: 'r', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, fontSize: 10.5, color: C.ok } }, [
                  h('span', { key: 'l' }, '连接成功 · ' + String(result.latency_ms || 0) + 'ms'),
                  result.server && result.server.version ? h('span', { key: 'v', style: { color: C.text2 } }, '· ' + String(result.server.name || '') + ' ' + String(result.server.version)) : null,
                  h('span', { key: 'c', style: { color: C.text2 } }, '· ' + String((result.tools || []).length) + ' 个工具'),
                ].concat((result.tools || []).slice(0, 8).map(function (tool) { return h(Chip, { key: 't-' + tool.name, text: String(tool.name), color: C.text2 }) })))
              : h('div', { key: 'r', title: String(result.stderr || ''), style: { fontSize: 10.5, color: C.err, wordBreak: 'break-all' } }, '连接失败：' + String(result.error || '未知原因'))),
        ]) : null,
      ])
    }

    function ExpertRow(props) {
      const expert = props.expert || {}
      const [open, setOpen] = useState(false)
      const [hover, hoverProps] = useHover()
      return h('div', Object.assign({ style: { borderBottom: '1px solid ' + S.hairline, padding: '8px 10px', background: hover ? S.hover : 'transparent', transition: 'background ' + T.fast + ' ' + T.ease } }, hoverProps), [
        h('div', { key: 'l1', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
          h(Icon, { key: 'i', name: 'user', size: 12 }),
          h('span', { key: 'n', style: { fontSize: 13, fontWeight: 600, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(expert.name || expert.id || '')),
          expert.isDefault === true ? h(Chip, { key: 'd', text: '默认', color: C.brand }) : null,
          expert.broken ? h(Chip, { key: 'b', text: '异常', color: C.err }) : null,
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'o', size: 'xs', onClick: function () { setOpen(!open) } }, open ? '收起' : '详情'),
          h(Button, { key: 'c', size: 'xs', iconOnly: true, icon: 'copy', title: '复制 id', onClick: function () { copyText(String(expert.id || '')).then(function (done) { if (done) props.onCopied('专家 id 已复制') }) } }),
        ]),
        h('div', { key: 'desc', title: String(expert.description || ''), style: { fontSize: 11.5, color: C.text2, paddingLeft: 20, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(expert.description || '—')),
        open ? h('div', { key: 'more', style: { fontSize: 11, color: C.text2, paddingLeft: 20, paddingTop: 4, display: 'flex', gap: 14, flexWrap: 'wrap' } }, [
          h('span', { key: 'id' }, 'id: ' + String(expert.id || '—')),
          expert.pluginCount === null || expert.pluginCount === undefined ? null : h('span', { key: 'p' }, '组合行 ' + String(expert.pluginCount)),
          expert.broken ? h('span', { key: 'e', style: { color: C.err } }, String(expert.broken)) : null,
        ]) : null,
      ])
    }

    function SkillRow(props) {
      const skill = props.skill || {}
      const [open, setOpen] = useState(false)
      const [hover, hoverProps] = useHover()
      const source = SOURCE_LABELS[skill.source] || String(skill.source || '—')
      return h('div', Object.assign({ style: { borderBottom: '1px solid ' + S.hairline, padding: '8px 10px', background: hover ? S.hover : 'transparent', transition: 'background ' + T.fast + ' ' + T.ease } }, hoverProps), [
        h('div', { key: 'l1', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
          h(Icon, { key: 'i', name: 'book', size: 12 }),
          h('code', { key: 'n', style: { fontFamily: MONO, fontSize: 12, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(skill.name || '')),
          h(Chip, { key: 's', text: source, color: C.text2 }),
          skill.modelInvocable === false ? h(Chip, { key: 'm', text: '仅用户', color: C.warn }) : null,
          h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'o', size: 'xs', onClick: function () { setOpen(!open) } }, open ? '收起' : '详情'),
          h(Button, { key: 'c', size: 'xs', iconOnly: true, icon: 'copy', title: '复制名称', onClick: function () { copyText(String(skill.name || '')).then(function (done) { if (done) props.onCopied('技能名已复制') }) } }),
          skill.path === null || skill.path === undefined ? null : h(Button, { key: 'p', size: 'xs', iconOnly: true, icon: 'copy', title: '复制技能路径', onClick: function () { copyText(String(skill.path || '')).then(function (done) { if (done) props.onCopied('技能路径已复制') }) } }),
        ]),
        h('div', { key: 'desc', title: String(skill.description || ''), style: { fontSize: 11.5, color: C.text2, paddingLeft: 20, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(skill.description || '—')),
        open ? h('div', { key: 'more', style: { fontSize: 11, color: C.text2, paddingLeft: 20, paddingTop: 4, display: 'flex', flexDirection: 'column', gap: 2 } }, [
          skill.whenToUse === '' ? null : h('span', { key: 'w' }, '何时使用：' + String(skill.whenToUse)),
          h('span', { key: 'p' }, 'provider: ' + String(skill.provider || '—')),
          skill.path === null ? null : h('span', { key: 'path', style: { fontFamily: MONO, wordBreak: 'break-all' } }, String(skill.path)),
        ]) : null,
      ])
    }

    function SkillCatalogCard(props) {
      const skill = props.skill || {}
      return h('div', { style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 96 } }, [
        h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } }, [
          h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(skill.name || skill.id)),
          h(Chip, { key: 'l', text: String(skill.license || ''), color: C.text2 }),
        ]),
        h('div', { key: 's', title: String(skill.summary || ''), style: { fontSize: 10.5, color: C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(skill.summary || '')),
        h('div', { key: 'r', style: { fontSize: 9.5, color: C.text2, fontFamily: MONO } }, '需要：' + (skill.requires || []).join(' · ')),
        h('div', { key: 'ops', style: { display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 'auto' } }, [
          h(Button, {
            key: 'c', size: 'xs', icon: 'copy', title: '复制安装命令',
            onClick: function () { copyText(String(skill.install || '')).then(function (done) { if (done && props.onCopied) props.onCopied('安装命令已复制') }) },
          }, '复制安装命令'),
          h(Button, {
            key: 'repo', size: 'xs', icon: 'open', title: '打开官方仓库',
            onClick: function () { window.open('https://github.com/' + String(skill.repo || ''), '_blank', 'noopener') },
          }, '仓库'),
          h(Button, {
            key: 'go', size: 'xs', variant: 'primary',
            onClick: function () { if (typeof props.onInstall === 'function') props.onInstall(skill) },
          }, '让 agent 安装'),
        ]),
      ])
    }

    function CliRow(props) {
      const entry = props.entry || {}
      const detected = entry.detected || {}
      const installed = detected.installed === true
      const auth = detected.auth || null
      const [hover, hoverProps] = useHover()
      const [open, setOpen] = useState(false)
      const phase = String(props.phase || entry.phase || (installed ? (auth && auth.status === 'needs_login' ? 'needs_login' : 'installed') : 'absent'))
      const PHASE_LABELS = { absent: '未安装', installed: '已安装', needs_login: '未登录', authenticated: '已登录', reachable: '可达' }
      const PHASE_COLORS = { absent: C.idle, installed: C.ok, needs_login: C.warn, authenticated: C.ok, reachable: C.brand }
      const stateText = PHASE_LABELS[phase] || phase
      const stateColor = PHASE_COLORS[phase] || C.text2
      const configPaths = Array.isArray(entry.configPaths) ? entry.configPaths : []
      const envKeys = Array.isArray(entry.envKeys) ? entry.envKeys : []
      return h('div', Object.assign({
        style: {
          border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 11px',
          display: 'flex', flexDirection: 'column', gap: 6, transition: 'background ' + T.fast + ' ' + T.ease,
          background: hover ? S.hover : S.panel,
        },
      }, hoverProps), [
        h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 7 } }, [
          h(Glyph, { key: 'g', text: '>_', color: installed ? (stateColor === C.warn ? C.warn : C.ok) : C.idle }),
          h('code', { key: 'n', style: { fontFamily: MONO, fontSize: 12, flex: '0 0 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(entry.bin || entry.id || '')),
          entry.name_zh ? h('span', { key: 'z', title: withZh(entry.bin || entry.id, entry.name_zh), style: { fontSize: 10.5, color: C.text2, flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '（' + String(entry.name_zh) + '）') : null,
          h(Chip, { key: 's', text: stateText, color: stateColor }),
          h(Button, { key: 'd', size: 'xs', iconOnly: true, icon: 'chevron', title: '详情', onClick: function () { setOpen(!open) } }),
        ]),
        h('div', { key: 'ver', title: String(detected.path || ''), style: { fontSize: 10.5, color: C.text2, fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
          installed ? (String(detected.version || '—') + (auth && auth.status === 'needs_login' ? ' · ' + String(entry.authHint || '需要登录') : '')) : String(entry.install || '')),
        h('div', { key: 'act', style: { display: 'flex', gap: 5 } }, [
          installed ? null : h(Button, {
            key: 'inst', size: 'xs', variant: 'primary', title: '通过中枢安装（白名单命令）',
            onClick: function () { if (typeof props.onInstall === 'function') props.onInstall(entry) },
          }, '安装'),
          h(Button, { key: 'i', size: 'xs', iconOnly: true, icon: 'copy', title: '复制安装命令', onClick: function () { copyText(String(entry.install || '')).then(function (done) { if (done) props.onCopied('安装命令已复制') }) } }),
          String(entry.authHint || '') === '' ? null : h(Button, { key: 'a', size: 'xs', iconOnly: true, icon: 'link', title: '复制鉴权命令', onClick: function () { copyText(String(entry.authHint)).then(function (done) { if (done) props.onCopied('鉴权提示已复制') }) } }),
          String(entry.docs || '') === '' ? null : h(Button, { key: 'c', size: 'xs', iconOnly: true, icon: 'open', title: '打开官方文档', onClick: function () { openUrl(String(entry.docs)) } }),
        ]),
        open ? h('div', { key: 'detail', style: { borderTop: '1px solid ' + S.hairline, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10.5, color: C.text2 } }, [
          configPaths.length === 0 ? null : h('div', { key: 'p' }, [h('span', { key: 'l' }, '配置：'), h('code', { key: 'v', style: { fontFamily: MONO, wordBreak: 'break-all' } }, configPaths.join('  '))]),
          envKeys.length === 0 ? null : h('div', { key: 'e', title: envKeys.map(function (key) { return withZh(key, entry.envKeyLabels ? entry.envKeyLabels[key] : '') }).join(' · ') }, [h('span', { key: 'l' }, '变量：'), h('code', { key: 'v', style: { fontFamily: MONO, wordBreak: 'break-all' } }, envKeys.map(function (key) { return withZh(key, entry.envKeyLabels ? entry.envKeyLabels[key] : '') }).join(' · '))]),
          h('div', { key: 'h' }, h(Button, { key: 'cp', size: 'xs', icon: 'copy', title: '复制环境变量名（不含值）', onClick: function () { copyText(envKeys.join('\n')).then(function (done) { if (done) props.onCopied('变量名已复制') }) } }, '复制变量名')),
        ]) : null,
      ])
    }

    function McpCatalogCard(props) {
      const entry = props.entry || {}
      const official = String(entry.trust || '').indexOf('官方') === 0
      const payload = String(entry.snippet || '') !== '' ? entry.snippet : String(entry.installHint || '')
      const [open, setOpen] = useState(false)
      const [hover, hoverProps] = useHover()
      const [patch, setPatch] = useState(null)
      const [applying, setApplying] = useState(false)

      function loadPatch() {
        fetch(BASE + '/mcp/patch?entryId=' + encodeURIComponent(String(entry.id || '')), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { setPatch(body || { ok: false, error: '空响应' }) })
          .catch(function () { setPatch({ ok: false, error: '补丁生成失败' }) })
      }

      function applyPatch() {
        if (applying === true) return
        setApplying(true)
        fetch(BASE + '/mcp/apply', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ entryId: entry.id, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '创建会话失败'))
            if (typeof props.onCopied === 'function') props.onCopied('已创建会话 ' + String(body.session_id || '').slice(0, 8) + '…，在左侧执行')
          })
          .catch(function (cause) { setPatch({ ok: false, error: cause && cause.message ? cause.message : '创建会话失败' }) })
          .then(function () { setApplying(false) })
      }
      return h('div', Object.assign({
        style: {
          border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 11px',
          display: 'flex', flexDirection: 'column', gap: 6, transition: 'background ' + T.fast + ' ' + T.ease,
          background: hover ? S.hover : S.panel,
        },
      }, hoverProps), [
        h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 7 } }, [
          h(Glyph, { key: 'g', text: 'M', color: official ? C.brand : C.warn }),
          h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            String(entry.name || entry.id || '') + (entry.name_zh && entry.name_zh !== entry.name ? '（' + String(entry.name_zh) + '）' : '')),
          official ? null : h(Chip, { key: 't', text: '社区', color: C.warn }),
        ]),
        h('div', { key: 'kv', style: { display: 'flex', gap: 10, fontSize: 10.5, color: C.text2 } }, [
          h('span', { key: 'k' }, entry.kind === 'bundle' ? 'DSH 插件' : (entry.kind === 'guide' ? '接入指引' : 'stdio MCP')),
          Array.isArray(entry.envKeys) ? h('span', {
            key: 'e',
            title: entry.envKeys.map(function (key) { return withZh(key, entry.envKeyLabels ? entry.envKeyLabels[key] : '') }).join('\n'),
            style: { fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 },
          }, entry.envKeys.length > 2
            ? entry.envKeys.slice(0, 2).map(function (key) { return withZh(key, entry.envKeyLabels ? entry.envKeyLabels[key] : '') }).join(' · ') + ' +' + String(entry.envKeys.length - 2)
            : entry.envKeys.map(function (key) { return withZh(key, entry.envKeyLabels ? entry.envKeyLabels[key] : '') }).join(' · ')) : null,
        ]),
        h('div', { key: 'act', style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' } }, [
          h(Button, { key: 'cp', size: 'xs', icon: 'copy', title: '复制配置', onClick: function () { copyText(payload).then(function (done) { if (done) props.onCopied(entry.kind === 'bundle' ? '安装命令已复制' : 'MCP 配置片段已复制') }) } }, '复制配置'),
          entry.kind === 'mcp-stdio' && Array.isArray(entry.envKeys) && entry.envKeys.length > 0 ? h(Button, {
            key: 'cred', size: 'xs', icon: 'key',
            onClick: function () { if (typeof props.onOpenCredentials === 'function') props.onOpenCredentials(entry.envKeys[0]) },
          }, '填写凭据') : null,
          entry.kind === 'mcp-stdio' ? h(Button, {
            key: 'patch', size: 'xs', variant: patch === null ? 'secondary' : 'primary',
            onClick: function () { if (patch === null) loadPatch(); else setPatch(null) },
          }, patch === null ? '生成补丁' : '收起补丁') : null,
          String(entry.consoleUrl || '') === '' ? null : h(Button, { key: 'cc', size: 'xs', iconOnly: true, icon: 'open', title: String(entry.consoleLabel || '打开创建页'), onClick: function () { openUrl(String(entry.consoleUrl)) } }),
          String(entry.authUrl || '') === '' ? null : h(Button, { key: 'au', size: 'xs', iconOnly: true, icon: 'link', title: String(entry.authLabel || '授权说明'), onClick: function () { openUrl(String(entry.authUrl)) } }),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          String(entry.note || '') === '' ? null : h(Button, {
            key: 'n', size: 'xs', variant: 'ghost',
            onClick: function () { setOpen(!open) },
          }, h(Icon, { name: 'chevron', size: 12 }), open ? '收起' : '说明'),
        ]),
        open && String(entry.note || '') !== '' ? h('div', { key: 'note', style: { fontSize: 11, lineHeight: '16px', color: C.text2 } }, String(entry.note)) : null,
        patch === null ? null : h('div', { key: 'patch', style: { borderTop: '1px solid ' + S.hairline, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 } }, [
          patch.ok === true
            ? h('div', { key: 'p', style: { display: 'flex', flexDirection: 'column', gap: 5 } }, [
                h('div', { key: 't', style: { fontSize: 10, color: C.text2 } }, '将追加到 profile 的 cordis.patch.yml（不自动写入）'),
                h('pre', { key: 'y', style: { margin: 0, padding: 7, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 6, fontSize: 10, lineHeight: '15px', fontFamily: MONO, color: C.text2, maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap' } }, String(patch.patch || '')),
                h('div', { key: 'ops', style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' } }, [
                  h(Button, { key: 'c', size: 'xs', icon: 'copy', onClick: function () { copyText(String(patch.patch || '')).then(function (done) { if (done) props.onCopied('补丁已复制') }) } }, '复制补丁'),
                  h(Button, { key: 'a', size: 'xs', variant: 'primary', disabled: applying, onClick: applyPatch }, applying ? '创建中…' : '让 agent 应用'),
                  patch.env_keys && patch.env_keys.length > 0 ? h('span', { key: 'e', style: { fontSize: 9.5, color: C.text2 } }, '需要填：' + patch.env_keys.join(' · ')) : null,
                ]),
              ])
            : h('div', { key: 'err', style: { fontSize: 10.5, color: C.warn } }, String(patch.error || '该条目暂不支持生成补丁')),
        ]),
        null,
      ])
    }

    // ------------------------------------------------ feishu one-click flow

    function FeishuOneClick(props) {
      const [phase, setPhase] = useState('idle')
      const [flow, setFlow] = useState(null)
      const [message, setMessage] = useState('')
      const [appId, setAppId] = useState('')
      const timer = useRef(null)
      const cancelled = useRef(false)

      useEffect(function () {
        return function () {
          cancelled.current = true
          if (timer.current !== null) { clearInterval(timer.current); timer.current = null }
        }
      }, [])

      function stop() { if (timer.current !== null) { clearInterval(timer.current); timer.current = null } }

      function pollOnce(started) {
        fetch(BASE + '/feishu/create/poll', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ device_code: started.device_code }),
        }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (cancelled.current) return
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '轮询失败')
            const body = result.body
            if (body.status === 'pending') {
              if (body.slow_down === true && typeof body.interval === 'number') {
                stop(); timer.current = setInterval(function () { pollOnce(started) }, Math.max(3, body.interval) * 1000)
              }
              return
            }
            stop()
            if (body.status === 'success') {
              setPhase('success'); setAppId(String(body.app_id || ''))
              setMessage(String(body.note || '已创建并写入配置'))
              if (typeof props.onCreated === 'function') props.onCreated(body)
              return
            }
            setPhase(body.status === 'denied' ? 'denied' : 'error')
            setMessage(String(body.error || '授权未完成'))
          }).catch(function (cause) {
            if (cancelled.current) return
            stop(); setPhase('error'); setMessage(cause && cause.message ? cause.message : '轮询失败')
          })
      }

      function start() {
        stop(); setPhase('starting'); setMessage('')
        fetch(BASE + '/feishu/create', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ appName: 'DSH 助手' }),
        }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '发起失败')
            const started = result.body
            setFlow(started); setPhase('waiting')
            openUrl(String(started.verification_url))
            pollOnce(started)
            timer.current = setInterval(function () { pollOnce(started) }, Math.max(3, Number(started.interval) || 5) * 1000)
          }).catch(function (cause) { setPhase('error'); setMessage(cause && cause.message ? cause.message : '发起失败') })
      }

      const busy = phase === 'starting' || phase === 'waiting'
      const tone = phase === 'error' || phase === 'denied' ? C.err : (phase === 'success' ? C.ok : C.text2)
      return h('div', { style: { borderTop: '1px solid ' + C.border, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 4 } }, [
        h('div', { key: 'row', style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' } }, [
          h(Button, { key: 's', variant: 'primary', size: 'xs', disabled: busy, onClick: start },
            phase === 'starting' ? '发起中…' : (phase === 'waiting' ? '等待扫码…' : '一键创建飞书机器人')),
          phase === 'waiting' && flow !== null ? h(Button, { key: 'r', size: 'xs', icon: 'open', onClick: function () { openUrl(String(flow.verification_url)) } }, '重新打开') : null,
          phase === 'waiting' && flow !== null ? h(Button, { key: 'c', size: 'xs', icon: 'copy', title: '复制链接', onClick: function () { copyText(String(flow.verification_url)).then(function (done) { if (done) setMessage('链接已复制') }) } }) : null,
          phase === 'waiting' ? h(Button, { key: 'x', size: 'xs', onClick: function () { stop(); setPhase('idle'); setMessage('已取消') } }, '取消') : null,
          phase === 'success' ? h(Button, { key: 'a', size: 'xs', onClick: start }, '再建一个') : null,
        ]),
        phase === 'waiting' && flow !== null && String(flow.user_code || '') !== '' ? h('div', { key: 'code', style: { fontSize: 10.5, color: C.text2 } }, '确认码 ' + String(flow.user_code) + ' · ' + String(Math.max(1, Math.round(Number(flow.expires_in || 300) / 60))) + ' 分钟内有效') : null,
        message === '' ? null : h('div', { key: 'm', role: 'status', style: { fontSize: 11, lineHeight: '16px', color: tone } }, message + (phase === 'success' && appId !== '' ? '（App ID ' + appId + '）' : '')),
      ])
    }

    /**
     * 飞书闭环：① 创建应用（设备流）→ ② 配置回调地址 → ③ 授权用户身份（OAuth）。
     * 每一步都从 Host 的 /feishu/state 回收状态，弹回面板也仍然知道走到哪一步。
     */
    function FeishuFlow(props) {
      const [state, setState] = useState(null)
      const [error, setError] = useState('')
      const [authorizing, setAuthorizing] = useState(false)
      const [notice, setNotice] = useState('')
      const poll = useRef(null)
      const cancelled = useRef(false)

      function stopPoll() {
        if (poll.current !== null) { clearInterval(poll.current); poll.current = null }
      }

      const refresh = useCallback(function () {
        return fetch(BASE + '/feishu/state', { headers: { accept: 'application/json' }, cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (cancelled.current) return
            if (body && body.ok !== false) setState(body)
            else setError(String((body && body.error) || '状态读取失败'))
          })
          .catch(function (cause) {
            if (!cancelled.current) setError(cause && cause.message ? cause.message : '状态读取失败')
          })
      }, [])

      useEffect(function () {
        cancelled.current = false
        refresh()
        return function () { cancelled.current = true; stopPoll() }
      }, [refresh])

      function startAuthorize() {
        setError('')
        setNotice('')
        setAuthorizing(true)
        fetch(BASE + '/feishu/authorize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '发起授权失败')
            openUrl(String(result.body.authorize_url))
            setNotice('已打开飞书授权页：完成后回到这里，状态会自动更新')
            stopPoll()
            const started = Date.now()
            poll.current = setInterval(function () {
              if (Date.now() - started > 10 * 60 * 1000) { stopPoll(); setAuthorizing(false); setNotice('授权超时，可重新发起'); return }
              refresh().then(function () {
                // state 更新后由 effect 视觉反映；这里只负责到点停止
              })
            }, 3000)
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '发起授权失败') })
          .then(function () { setAuthorizing(false) })
      }

      // 授权成功即停轮询
      useEffect(function () {
        if (state && state.authorized === true) { stopPoll(); setAuthorizing(false) }
      }, [state])

      const configured = Boolean(state && state.configured)
      const authorized = Boolean(state && state.authorized)
      const appId = state && typeof state.app_id === 'string' ? state.app_id : ''
      const redirectUri = state && typeof state.redirect_uri === 'string' ? state.redirect_uri : ''
      const domain = state && typeof state.domain === 'string' && state.domain !== '' ? state.domain : 'https://open.feishu.cn'
      const secureUrl = appId === '' ? '' : domain + '/app/' + appId + '/safe'

      function stepRow(index, title, done, active, body) {
        const chip = done ? { text: '已完成', color: C.ok } : (active ? { text: '进行中', color: C.brand } : { text: '待办', color: C.idle })
        return h('div', { key: 's' + String(index), style: { display: 'flex', gap: 8, padding: '8px 0', borderTop: index === 1 ? 'none' : '1px solid ' + S.hairline } }, [
          h('span', {
            key: 'n',
            style: {
              width: 18, height: 18, borderRadius: 999, flex: '0 0 auto', marginTop: 1,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 10, fontWeight: 600, fontFamily: MONO,
              background: done ? tint(C.layer, C.ok, 16) : (active ? S.accentSoft : S.panel),
              color: done ? C.ok : (active ? C.brand : C.text2),
              border: '1px solid ' + S.hairline,
            },
          }, String(index)),
          h('div', { key: 'b', style: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 } }, [
            h('div', { key: 'h', style: { display: 'flex', alignItems: 'center', gap: 6 } }, [
              h('span', { key: 't', style: { fontSize: 12, fontWeight: 600 } }, title),
              h(Chip, { key: 'c', text: chip.text, color: chip.color }),
            ]),
            body,
          ]),
        ])
      }

      return h('div', { style: { borderTop: '1px solid ' + S.hairline, paddingTop: 6, display: 'flex', flexDirection: 'column' } }, [
        h('div', { key: 'hd', style: { display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 2 } }, [
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', iconOnly: true, icon: 'refresh', title: '刷新状态', onClick: refresh }),
        ]),
        stepRow(1, '创建应用', configured, !configured, h('div', { key: 'b1', style: { display: 'flex', flexDirection: 'column', gap: 4 } }, [
          configured ? h('div', { key: 'done', style: { fontSize: 11, color: C.text2 } }, 'App ID ' + String(state.app_id_masked || '') + ' · 已写入 dsh-feishu 配置') : null,
          configured ? null : h(FeishuOneClick, { key: 'one', onCreated: function () { refresh() } }),
        ])),
        stepRow(2, '配置回调地址（飞书后台加一次）', authorized, configured && !authorized, h('div', { key: 'b2', style: { display: 'flex', flexDirection: 'column', gap: 5 } }, [
          h('div', { key: 'u', style: { display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' } }, [
            h('code', { key: 'c', title: redirectUri, style: { fontFamily: MONO, fontSize: 10.5, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 4, padding: '1px 5px', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, redirectUri || '（等待状态）'),
            h(Button, { key: 'cp', size: 'xs', iconOnly: true, icon: 'copy', title: '复制回调地址', onClick: function () { copyText(redirectUri).then(function (done) { if (done) setNotice('回调地址已复制') }) } }),
            secureUrl === '' ? null : h(Button, { key: 'op', size: 'xs', icon: 'open', title: '打开应用安全设置', onClick: function () { openUrl(secureUrl) } }, '安全设置'),
          ]),
          h('div', { key: 'h', style: { fontSize: 10.5, color: C.text2, lineHeight: '15px' } }, '在「安全设置 → 重定向 URL」里粘贴一次即可；之后授权不需要再改。'),
        ])),
        stepRow(3, '授权用户身份', authorized, configured && !authorized, h('div', { key: 'b3', style: { display: 'flex', flexDirection: 'column', gap: 4 } }, [
          authorized
            ? h('div', { key: 'a', style: { fontSize: 11, color: C.ok } }, '已授权' + (state.token_expires_at === '' ? '' : ' · 到期 ' + shortTime(state.token_expires_at)))
            : h('div', { key: 'btn', style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' } }, [
                h(Button, { key: 'go', size: 'xs', variant: 'primary', disabled: !configured || authorizing, onClick: startAuthorize }, authorizing ? '等待授权…' : '发起授权'),
                h('span', { key: 'h', style: { fontSize: 10.5, color: C.text2 } }, '授权后可使用用户身份访问私有资源'),
              ]),
        ])),
        error === '' ? null : h('div', { key: 'err', role: 'alert', style: { fontSize: 10.5, color: C.err } }, error),
        notice === '' ? null : h('div', { key: 'n', role: 'status', style: { fontSize: 10.5, color: C.text2 } }, notice),
        authorized ? h('div', { key: 'done', style: { marginTop: 4, fontSize: 10.5, color: C.ok } }, '闭环完成：应用已创建、用户已授权。可以让 agent 发一条测试消息。') : null,
      ])
    }

    /**
     * 持续状态机订阅：SSE 推送 + 8s 兜底轮询。面板不再「刷新才更新」。
     */
    function useMachine(initial) {
      const [snapshot, setSnapshot] = useState(initial || null)
      const refresh = useCallback(function () {
        return fetch(BASE + '/state', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setSnapshot(body); return body })
          .catch(function () { return null })
      }, [])
      useEffect(function () {
        if (initial) return undefined
        let closed = false
        let source = null
        let timer = null
        function pull() {
          fetch(BASE + '/state', { cache: 'no-store' })
            .then(function (r) { return r.json() })
            .then(function (body) { if (!closed && body && body.ok !== false) setSnapshot(body) })
            .catch(function () { /* 保持上一次快照 */ })
        }
        pull()
        if (typeof EventSource === 'function') {
          try {
            source = new EventSource(BASE + '/events')
            source.onmessage = function (event) {
              try {
                const data = JSON.parse(event.data)
                if (data && data.snapshot) setSnapshot(data.snapshot)
              } catch (error) { /* 忽略心跳 */ }
            }
          } catch (error) { source = null }
        }
        timer = setInterval(pull, 8000)
        return function () {
          closed = true
          if (timer !== null) clearInterval(timer)
          if (source !== null) source.close()
        }
      }, [initial])
      return [snapshot, refresh]
    }

    function relativeTime(iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const ms = Date.now() - Date.parse(iso)
      if (!Number.isFinite(ms) || ms < 0) return ''
      if (ms < 60_000) return '刚刚'
      if (ms < 3_600_000) return String(Math.floor(ms / 60_000)) + ' 分钟前'
      return String(Math.floor(ms / 3_600_000)) + ' 小时前'
    }

    /** 飞书状态机视图：每个阶段只有「当前可做的下一步」，状态由 SSE 推送。 */
    function FeishuMachine(props) {
      const snapshot = props.snapshot || null
      const feishu = snapshot && snapshot.feishu ? snapshot.feishu : null
      const serverPhase = feishu ? String(feishu.phase || 'idle') : 'idle'
      const [pendingPhase, setPendingPhase] = useState('')
      const phase = pendingPhase !== '' ? pendingPhase : serverPhase

      // 服务端状态追上本地乐观状态后，撤掉乐观覆盖（避免一直显示「处理中」）
      useEffect(function () {
        if (pendingPhase === '') return
        if (serverPhase === pendingPhase) { setPendingPhase(''); return }
        const settled = {
          authorizing: ['authorized', 'connected', 'error', 'expired'],
          creating: ['created', 'error', 'expired'],
          awaiting_redirect: ['authorized', 'connected', 'authorizing', 'error'],
        }[pendingPhase]
        if (settled && settled.indexOf(serverPhase) >= 0) setPendingPhase('')
      }, [serverPhase, pendingPhase])
      const artifacts = feishu && feishu.artifacts ? feishu.artifacts : {}
      const live = feishu && feishu.live ? feishu.live : {}
      const redirectUri = feishu && feishu.redirect_uri ? feishu.redirect_uri : ''
      const appIdMasked = String(artifacts.app_id_masked || live.app_id_masked || '')
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState('')
      const [error, setError] = useState('')
      const timer = useRef(null)
      const cancelled = useRef(false)

      useEffect(function () {
        cancelled.current = false
        return function () {
          cancelled.current = true
          if (timer.current !== null) clearInterval(timer.current)
        }
      }, [])

      function call(path, body) {
        return fetch(BASE + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body === undefined ? {} : body),
        }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
      }

      function startCreate() {
        setBusy(true); setError(''); setNotice('')
        setPendingPhase('creating')
        call('/feishu/create', { appName: 'DSH 助手' }).then(function (result) {
          if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '发起失败')
          const started = result.body
          openUrl(String(started.verification_url))
          setNotice('已打开飞书确认页（1 小时内有效）；完成后状态会自动更新')
          if (props.onRefresh) props.onRefresh()
          const startedAt = Date.now()
          if (timer.current !== null) clearInterval(timer.current)
          timer.current = setInterval(function () {
            if (Date.now() - startedAt > 10 * 60 * 1000) { clearInterval(timer.current); timer.current = null; return }
            call('/feishu/create/poll', { device_code: started.device_code })
              .then(function (poll) {
                if (cancelled.current) return
                if (poll.body && poll.body.status !== 'pending' && poll.body.status !== 'success') {
                  if (timer.current !== null) { clearInterval(timer.current); timer.current = null }
                }
                if (poll.body && poll.body.status !== 'pending') setBusy(false)
                if (props.onRefresh) props.onRefresh()
              })
              .catch(function () { /* 保持等待，交给状态机对账 */ })
          }, Math.max(3, Number(started.interval) || 5) * 1000)
        }).catch(function (cause) {
          setBusy(false)
          setPendingPhase('')
          setError(cause && cause.message ? cause.message : '发起失败')
        })
      }

      function emit(event) {
        setBusy(true); setError('')
        if (event === 'reset') setPendingPhase('idle')
        else setPendingPhase('awaiting_redirect')
        call('/state/event', { event: event }).then(function (result) {
          if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '状态更新失败')
          setNotice(event === 'reset' ? '已重置' : '已确认')
          if (props.onRefresh) props.onRefresh()
        }).catch(function (cause) {
          setPendingPhase('')
          setError(cause && cause.message ? cause.message : '状态更新失败')
        }).then(function () { setBusy(false) })
      }

      function startAuthorize() {
        setBusy(true); setError(''); setNotice('')
        setPendingPhase('authorizing')
        call('/feishu/authorize').then(function (result) {
          if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '发起授权失败')
          openUrl(String(result.body.authorize_url))
          setNotice('已打开飞书授权页；完成后回到面板，状态会自动变成「已授权」')
          if (props.onRefresh) props.onRefresh()
        }).catch(function (cause) {
          setPendingPhase('')
          setError(cause && cause.message ? cause.message : '发起授权失败')
        }).then(function () { setBusy(false) })
      }

      const phaseText = {
        idle: '未开始', creating: '通道对接中 · 等待飞书确认创建', created: '已创建，待登记回调',
        awaiting_redirect: '待授权', authorizing: '授权中 · 通道对接中',
        authorized: '已授权 · 等待插件重连', connected: '凭据已就绪 · 待插件重连', expired: '授权已过期', error: '出错',
      }[phase] || phase
      const phaseColor = phase === 'authorized' || phase === 'connected' ? C.ok
        : (phase === 'error' || phase === 'expired' ? C.err : (phase === 'idle' ? C.idle : C.brand))
      const secureUrl = live.app_id ? String(live.domain || 'https://open.feishu.cn') + '/app/' + String(live.app_id) + '/safe' : ''
      const canAuthorize = phase === 'created' || phase === 'awaiting_redirect' || phase === 'authorized' || phase === 'connected' || phase === 'expired' || phase === 'error'
      const done = phase === 'authorized' || phase === 'connected'

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, [
          h('span', { key: 'dot', style: { width: 7, height: 7, borderRadius: 999, background: phaseColor } }),
          h('span', { key: 'p', style: { fontSize: 12, fontWeight: 600 } }, phaseText),
          feishu && feishu.since ? h('span', { key: 't', style: { fontSize: 10.5, color: C.text2 } }, relativeTime(feishu.since)) : null,
          appIdMasked === '' ? null : h('span', { key: 'id', style: { fontSize: 10.5, color: C.text2, fontFamily: MONO } }, appIdMasked),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', iconOnly: true, icon: 'refresh', title: '重新读取状态', onClick: function () { if (props.onRefresh) props.onRefresh() } }),
        ]),
        phase === 'idle' || phase === 'error' || phase === 'expired' ? h('div', { key: 'a1', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } }, [
          h(Button, { key: 'c', size: 'xs', variant: 'primary', disabled: busy, onClick: startCreate }, busy ? '发起中…' : (phase === 'idle' ? '一键创建飞书机器人' : '重新创建应用')),
          phase === 'error' && feishu && feishu.last_error ? h('span', { key: 'e', style: { fontSize: 10.5, color: C.err } }, String(feishu.last_error)) : null,
        ]) : null,
        phase === 'creating' ? h('div', { key: 'a2', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } }, [
          h('span', { key: 'h', style: { fontSize: 10.5, color: C.text2 } }, '等待你在飞书里确认创建（可重新打开链接）'),
          artifacts.verification_url ? h(Button, { key: 'o', size: 'xs', icon: 'open', onClick: function () { openUrl(String(artifacts.verification_url)) } }, '打开确认页') : null,
          artifacts.verification_url ? h(Button, { key: 'c', size: 'xs', iconOnly: true, icon: 'copy', title: '复制确认链接', onClick: function () { copyText(String(artifacts.verification_url)) } }) : null,
          h(Button, { key: 'x', size: 'xs', onClick: function () { emit('reset') } }, '取消'),
        ]) : null,
        phase === 'created' || phase === 'awaiting_redirect' ? h('div', { key: 'a3', style: { display: 'flex', flexDirection: 'column', gap: 5 } }, [
          h('div', { key: 'cb', style: { display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' } }, [
            h('code', { key: 'u', title: redirectUri, style: { fontFamily: MONO, fontSize: 10.5, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 4, padding: '1px 5px', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, redirectUri || '（回调地址待取）'),
            h(Button, { key: 'cp', size: 'xs', iconOnly: true, icon: 'copy', title: '复制回调地址', onClick: function () { copyText(redirectUri).then(function (done) { if (done) setNotice('回调地址已复制') }) } }),
            secureUrl === '' ? null : h(Button, { key: 'op', size: 'xs', icon: 'open', onClick: function () { openUrl(secureUrl) } }, '安全设置'),
          ]),
          h('div', { key: 'ops', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, [
            phase === 'created' ? h(Button, { key: 'ack', size: 'xs', disabled: busy, onClick: function () { emit('redirect.acknowledged') } }, '我已添加回调') : null,
            h(Button, { key: 'au', size: 'xs', variant: 'primary', disabled: busy || !canAuthorize, onClick: startAuthorize }, busy ? '处理中…' : '发起用户授权'),
            h(Button, { key: 'rs', size: 'xs', onClick: function () { emit('reset') } }, '重置'),
          ]),
          h('div', { key: 'hint', style: { fontSize: 10.5, color: C.text2 } }, '飞书要求回调地址在「安全设置 → 重定向 URL」登记一次（无 API 可代改）。'),
        ]) : null,
        phase === 'authorizing' ? h('div', { key: 'a4', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } }, [
          h('span', { key: 'h', style: { fontSize: 10.5, color: C.text2 } }, '等待浏览器完成授权…完成后自动更新'),
          artifacts.authorize_url ? h(Button, { key: 'o', size: 'xs', icon: 'open', onClick: function () { openUrl(String(artifacts.authorize_url)) } }, '重新打开授权页') : null,
          h(Button, { key: 'x', size: 'xs', onClick: function () { emit('reset') } }, '取消'),
        ]) : null,
        done ? h('div', { key: 'a5', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } }, [
          h('span', { key: 'h', style: { fontSize: 10.5, color: C.ok } }, '闭环完成：应用已创建、用户已授权' + (live.token_expires_at ? ' · 到期 ' + shortTime(live.token_expires_at) : '')),
          h(Button, { key: 're', size: 'xs', disabled: busy, onClick: startAuthorize }, '重新授权'),
          h(Button, { key: 'rs2', size: 'xs', onClick: function () { emit('reset') } }, '重置'),
        ]) : null,
        error === '' ? null : h('div', { key: 'err', role: 'alert', style: { fontSize: 10.5, color: C.err } }, error),
        notice === '' ? null : h('div', { key: 'notice', role: 'status', style: { fontSize: 10.5, color: C.text2 } }, notice),
      ])
    }

    /**
     * 凭据档案（M4）：profiles + refs + 轮换。列表永远只显示掩码；
     * 写入走 POST /credentials/profile（同源 JSON），值不回显。
     */
    function ProfilePanel(props) {
      const seed = props && props.storeData ? props.storeData : null
      const [store, setStore] = useState(seed)
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')
      const [error, setError] = useState('')
      const [creating, setCreating] = useState(false)
      const [profileName, setProfileName] = useState('')
      const [draft, setDraft] = useState('')

      const load = useCallback(function () {
        return fetch(BASE + '/credentials/store', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setStore(body) })
          .catch(function () { /* 保留旧列表 */ })
      }, [])

      useEffect(function () { if (seed === null) load() }, [seed, load])

      function submit(payload) {
        setBusy(true); setError(''); setMessage('')
        fetch(BASE + '/credentials/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '操作失败')
            setStore(result.body)
            setMessage(payload.action === 'delete' ? '已删除' : '已保存（值不回显）')
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '操作失败') })
          .then(function () { setBusy(false) })
      }

      function rotate(id) {
        setBusy(true); setError('')
        fetch(BASE + '/credentials/rotate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: id }) })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) { setStore(body); setMessage('已记录轮换时间') } })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '轮换失败') })
          .then(function () { setBusy(false) })
      }

      function parseDraft(text) {
        const values = {}
        for (const line of String(text).split(/\r?\n/)) {
          const trimmed = line.trim()
          if (trimmed === '' || trimmed.startsWith('#')) continue
          const index = trimmed.indexOf('=')
          if (index <= 0) continue
          values[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim()
        }
        return values
      }

      const profiles = store && Array.isArray(store.profiles) ? store.profiles : []
      const refs = store && Array.isArray(store.refs) ? store.refs : []
      const secrets = store && Array.isArray(store.secrets) ? store.secrets : []

      return h('div', { style: { border: '1px solid ' + S.hairline, borderRadius: 12, background: S.panel, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
        h('div', { key: 'hd', style: { display: 'flex', alignItems: 'center', gap: 6 } }, [
          h('span', { key: 't', style: { fontSize: 12, fontWeight: 600 } }, '凭据档案'),
          h('span', { key: 'c', style: { fontSize: 10.5, color: C.text2 } }, String(profiles.length) + ' 个 profile · ' + String(refs.length) + ' 个引用'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'n', size: 'xs', icon: 'plus', onClick: function () { setCreating(!creating) } }, creating ? '收起' : '新建'),
        ]),
        profiles.length === 0 ? h('div', { key: 'empty', style: { fontSize: 10.5, color: C.text2 } }, '还没有 profile：可以给阿里云/AWS 建 `vendor:name` 档案，值只写入 0600 文件、永不回显。') : null,
        profiles.map(function (profile) {
          return h('div', { key: profile.id, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', border: '1px solid ' + S.hairline, borderRadius: 8, background: S.row, flexWrap: 'wrap' } }, [
            h('code', { key: 'id', style: { fontFamily: MONO, fontSize: 11.5, color: C.text } }, String(profile.id)),
            h('span', { key: 'k', style: { fontSize: 10.5, color: C.text2 } }, String(profile.keys.length) + ' 个变量'),
            profile.needs_rotation ? h(Chip, { key: 'r', text: '建议轮换', color: C.warn }) : h(Chip, { key: 'r', text: '轮换 ' + String(profile.age_days) + ' 天前', color: C.ok }),
            h('span', { key: 's', style: { flex: '1 1 auto' } }),
            h(Button, { key: 'rot', size: 'xs', onClick: function () { rotate(profile.id) }, disabled: busy }, '轮换'),
            h(Button, {
              key: 'del', size: 'xs', tone: 'danger', disabled: busy,
              onClick: function () {
                if (typeof window === 'undefined' || typeof window.confirm !== 'function') return
                if (!window.confirm('删除 profile「' + String(profile.id) + '」？该操作不可撤销。')) return
                submit({ action: 'delete', profile: profile.id })
              },
            }, '删除'),
          ])
        }),
        refs.length === 0 ? null : h('div', { key: 'refs', style: { display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 4, borderTop: '1px solid ' + S.hairline } },
          refs.map(function (ref) {
            return h('div', { key: ref.key, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: C.text2, flexWrap: 'wrap' } }, [
              h('code', { key: 'k', style: { fontFamily: MONO, color: C.text } }, String(ref.key)),
              h('span', { key: 'p' }, '← ' + String(ref.path) + ' #' + String(ref.pointer)),
              h(Chip, { key: 'r', text: ref.resolved ? '可解析' : '未找到', color: ref.resolved ? C.ok : C.warn }),
            ])
          })),
        creating ? h('div', { key: 'form', style: { display: 'flex', flexDirection: 'column', gap: 5, borderTop: '1px solid ' + S.hairline, paddingTop: 6 } }, [
          h('input', {
            key: 'name', value: profileName, placeholder: 'profile 名，例如 aws:prod 或 aliyun:readonly',
            'aria-label': 'profile 名',
            onChange: function (event) { setProfileName(event.target.value) },
            style: { padding: '5px 8px', fontSize: 11.5, fontFamily: MONO, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, outline: 'none' },
          }),
          h('textarea', {
            key: 'values', value: draft, rows: 3,
            placeholder: 'KEY=VALUE，每行一条（值只写入 0600 文件，不回显）',
            'aria-label': '变量',
            onChange: function (event) { setDraft(event.target.value) },
            style: { padding: '6px 8px', fontSize: 11, fontFamily: MONO, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, outline: 'none', resize: 'vertical' },
          }),
          h('div', { key: 'act', style: { display: 'flex', gap: 6 } }, [
            h(Button, {
              key: 'save', size: 'xs', variant: 'primary', disabled: busy,
              onClick: function () {
                submit({ action: 'save', profile: profileName.trim(), values: parseDraft(draft) })
                setCreating(false); setProfileName(''); setDraft('')
              },
            }, busy ? '保存中…' : '保存'),
            h(Button, { key: 'cancel', size: 'xs', onClick: function () { setCreating(false); setDraft('') } }, '取消'),
          ]),
        ]) : null,
        secrets.length === 0 ? null : h('div', { key: 'sec', style: { fontSize: 10.5, color: C.text2 } }, '全局 secrets：' + secrets.map(function (item) { return withZh(item.key, item.label) }).join(' · ')),
        message === '' ? null : h('div', { key: 'msg', role: 'status', style: { fontSize: 10.5, color: C.ok } }, message),
        error === '' ? null : h('div', { key: 'err', role: 'alert', style: { fontSize: 10.5, color: C.err } }, error),
      ])
    }

    /** 作用域执行（M5）：只读命令直接跑，输出已由 Host 脱敏；写命令需 grant。 */
    function ExecPanel(props) {
      const seed = props && props.templatesData ? props.templatesData : null
      const [templates, setTemplates] = useState(seed ? seed.templates || null : null)
      const [selected, setSelected] = useState({})
      const [profileSel, setProfileSel] = useState({})
      const [running, setRunning] = useState('')
      const [results, setResults] = useState({})
      const [error, setError] = useState('')
      const profiles = props && Array.isArray(props.profiles) ? props.profiles : []

      useEffect(function () {
        if (seed !== null) return
        fetch(BASE + '/exec/templates', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setTemplates(body.templates || []) })
          .catch(function () { /* 保留空列表 */ })
      }, [seed])

      function run(vendor, command) {
        setRunning(vendor); setError('')
        fetch(BASE + '/exec/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ vendor: vendor, templateId: command.id, profile: profileSel[vendor] || '' }),
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            setResults(Object.assign({}, results, { [vendor]: result.body }))
            if (!result.ok) setError(String((result.body && (result.body.error || result.body.stderr)) || '执行失败'))
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '执行失败') })
          .then(function () { setRunning('') })
      }

      const list = templates === null ? [] : templates
      return h('div', { style: { border: '1px solid ' + S.hairline, borderRadius: 12, background: S.panel, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
        h('div', { key: 'hd', style: { display: 'flex', alignItems: 'center', gap: 6 } }, [
          h('span', { key: 't', style: { fontSize: 12, fontWeight: 600 } }, '运行（只读）'),
          h('span', { key: 'c', style: { fontSize: 10.5, color: C.text2 } }, String(list.length) + ' 个厂商模板'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h('span', { key: 'n', style: { fontSize: 10, color: C.text2 } }, '输出已脱敏 · 写命令需 grant'),
        ]),
        list.length === 0 ? h('div', { key: 'e', style: { fontSize: 10.5, color: C.text2 } }, '模板加载中…') : null,
        list.map(function (entry) {
          const commands = Array.isArray(entry.commands) ? entry.commands : []
          const chosen = commands.find(function (item) { return item.id === selected[entry.vendor] }) || commands[0]
          const vendorProfiles = profiles.filter(function (profile) { return String(profile.id).indexOf(entry.vendor + ':') === 0 })
          const result = results[entry.vendor] || null
          return h('div', { key: entry.vendor, style: { borderTop: '1px solid ' + S.hairline, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 4 } }, [
            h('div', { key: 'row', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, [
              h('code', { key: 'v', style: { fontFamily: MONO, fontSize: 11.5, width: 90 } }, String(entry.vendor)),
              h('select', {
                key: 'cmd', value: chosen ? chosen.id : '', 'aria-label': '命令',
                onChange: function (event) { setSelected(Object.assign({}, selected, { [entry.vendor]: event.target.value })) },
                style: { fontSize: 11, padding: '3px 6px', border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text },
              }, commands.map(function (command) { return h('option', { key: command.id, value: command.id }, command.label + (command.write ? '（写）' : '')) })),
              vendorProfiles.length === 0 ? null : h('select', {
                key: 'prof', value: profileSel[entry.vendor] || '', 'aria-label': 'profile',
                onChange: function (event) { setProfileSel(Object.assign({}, profileSel, { [entry.vendor]: event.target.value })) },
                style: { fontSize: 11, padding: '3px 6px', border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text },
              }, [h('option', { key: '', value: '' }, '默认环境')].concat(vendorProfiles.map(function (profile) { return h('option', { key: profile.id, value: profile.id }, profile.id) }))),
              h(Button, {
                key: 'run', size: 'xs', variant: 'primary', disabled: running === entry.vendor,
                onClick: function () { if (chosen) run(entry.vendor, chosen) },
              }, running === entry.vendor ? '运行中…' : '运行'),
            ]),
            result === null ? null : h('div', { key: 'out', style: { fontSize: 10.5, color: C.text2, display: 'flex', flexDirection: 'column', gap: 2 } }, [
              h('div', { key: 'meta' }, '退出码 ' + String(result.exit_code) + ' · ' + String(result.elapsed_ms) + 'ms · 注入 ' + String(result.injected_keys || 0) + ' 个变量' + (result.audit ? ' · 已审计' : '')),
              h('pre', { key: 'pre', style: { margin: 0, padding: 6, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 6, maxHeight: 120, overflow: 'auto', fontFamily: MONO, fontSize: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, String(result.stdout || result.stderr || '（无输出）')),
            ]),
          ])
        }),
        error === '' ? null : h('div', { key: 'err', role: 'alert', style: { fontSize: 10.5, color: C.err } }, error),
      ])
    }

    /**
     * 环境变量 / 凭据发现（M3）：只显示「哪里有、有哪些名字、缺什么」，
     * 值一律掩码；数据来自只读的 GET /env。
     */
    function LeasePanel() {
      const [leases, setLeases] = useState([])
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')

      function load() {
        fetch(BASE + '/credentials/leases', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { setLeases(body && Array.isArray(body.leases) ? body.leases : []) })
          .catch(function () { setError('领用记录读取失败') })
      }
      useEffect(load, [])

      function revoke(id) {
        setBusy(id); setError('')
        fetch(BASE + '/credentials/leases/revoke', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: id, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { if (!body || body.ok === false) throw new Error(String((body && body.error) || '撤销失败')); load() })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '撤销失败') })
          .then(function () { setBusy('') })
      }

      const statusText = { active: '使用中', expired: '已过期', revoked: '已撤销', returned: '已归还' }
      const statusColor = { active: C.ok, expired: C.warn, revoked: C.err, returned: C.text2 }

      return h('div', { style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
        h('div', { key: 't', style: { display: 'flex', alignItems: 'center', gap: 6 } }, [
          h('span', { key: 'n', style: { fontSize: 12, fontWeight: 600 } }, '凭证领用记录'),
          h(Chip, { key: 'c', text: String(leases.length) + ' 条', color: C.text2 }),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', onClick: load }, '刷新'),
        ]),
        error === '' ? null : h('div', { key: 'e', style: { fontSize: 10, color: C.err } }, error),
        leases.length === 0
          ? h('div', { key: 'empty', style: { fontSize: 10.5, color: C.text2 } }, '还没有领用记录。智能体用 connector_credential_lease 工具领取（必须填 agent 与 purpose），或 POST /connector-hub/credentials/leases。')
          : h('div', { key: 'list', style: { display: 'flex', flexDirection: 'column' } }, leases.slice(0, 20).map(function (lease) {
              return h('div', { key: lease.id, style: { display: 'grid', gridTemplateColumns: '86px 110px 1fr 64px 64px', gap: 6, alignItems: 'center', padding: '5px 2px', borderTop: '1px solid ' + S.hairline, fontSize: 10.5 } }, [
                h('span', { key: 'id', style: { fontFamily: MONO, color: C.text2 } }, lease.id),
                h('span', { key: 'a', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, lease.agent),
                h('span', { key: 'p', title: lease.purpose, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: C.text2 } }, lease.keys.join(', ') + ' · ' + lease.purpose),
                h('span', { key: 'st', style: { color: statusColor[lease.status] || C.text2 } }, statusText[lease.status] || lease.status),
                lease.status === 'active'
                  ? h(Button, { key: 'rv', size: 'xs', disabled: busy === lease.id, onClick: function () { revoke(lease.id) } }, busy === lease.id ? '撤销中' : '撤销')
                  : h('span', { key: 'x', style: { fontSize: 9.5, color: C.text2, textAlign: 'right' } }, String(lease.expires_at || '').slice(5, 16)),
              ])
            })),
      ])
    }

    class CredentialPopupBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }
      static getDerivedStateFromError() { return { failed: true } }
      componentDidCatch(error) { console.error('credential popup render failed', error) }
      render() { return this.state.failed ? null : this.props.children }
    }

    function CredentialPopupSafe() {
      return h(CredentialPopupBoundary, null, h(CredentialPopup))
    }

    function CredentialPopup(props) {
      const [request, setRequest] = useState(props.initialRequest || null)
      const [values, setValues] = useState({})
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)

      useEffect(function () {
        if (props.initialRequest) return
        let alive = true
        function tick() {
          fetch(BASE + '/credential-requests', { cache: 'no-store' })
            .then(function (r) { return r.json() })
            .then(function (body) {
              if (!alive) return
              const list = body && Array.isArray(body.requests) ? body.requests : []
              setRequest(function (prev) {
                if (prev !== null) {
                  const still = list.find(function (item) { return item.id === prev.id })
                  if (still) return prev
                }
                return list.length > 0 ? list[0] : null
              })
            })
            .catch(function () { /* 静默重试 */ })
        }
        tick()
        const timer = setInterval(function () {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          tick()
        }, 1200)
        return function () { alive = false; clearInterval(timer) }
      }, [])

      useEffect(function () {
        setValues({})
        setError('')
        if (request === null) return
        function onKey(event) {
          if (event.key === 'Escape') {
            event.preventDefault()
            cancel()
          }
        }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [request && request.id])

      function submit() {
        if (busy || request === null) return
        setBusy(true); setError('')
        fetch(BASE + '/credential-requests/submit', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: request.id, values: values, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { if (!body || body.ok === false) throw new Error(String((body && body.error) || '提交失败')); setRequest(null); setValues({}) })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '提交失败') })
          .then(function () { setBusy(false) })
      }

      function cancel() {
        if (busy || request === null) return
        setBusy(true)
        fetch(BASE + '/credential-requests/cancel', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: request.id, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { if (!body || body.ok === false) throw new Error(String((body && body.error) || '取消失败')); setRequest(null) })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '取消失败') })
          .then(function () { setBusy(false) })
      }

      if (request === null) return null
      const fields = Array.isArray(request.fields) ? request.fields : []
      return h('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(12,16,24,0.42)', pointerEvents: 'auto',
        },
      }, h('div', {
        role: 'dialog', 'aria-modal': 'true', 'aria-label': String(request.displayName || '登录'),
        style: {
          width: 'min(380px, calc(100vw - 32px))', background: S.panel, border: '1px solid ' + S.hairline,
          borderRadius: 12, padding: '16px 16px 12px', boxShadow: '0 18px 50px rgba(0,0,0,.28)',
          display: 'flex', flexDirection: 'column', gap: 10,
        },
      }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 8 } }, [
          h('span', { key: 't', style: { fontSize: 14, fontWeight: 600 } }, String(request.displayName || '连接器') + ' 需要登录'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Chip, { key: 'c', text: '仅本次任务', color: C.text2 }),
        ]),
        h('div', { key: 'u', style: { fontSize: 11, color: C.text2, lineHeight: '16px' } }, String(request.usage || '为本次调用提供凭据。')),
        request.device ? h('div', { key: 'device', style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px', border: '1px solid ' + S.hairline, borderRadius: 8, background: S.row } }, [
          h('div', { key: 'l', style: { fontSize: 10, color: C.text2 } }, '在浏览器打开 GitHub，输入下面的代码：'),
          h('div', { key: 'code', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
            h('span', { key: 'c', style: { fontSize: 20, fontWeight: 700, letterSpacing: 2, fontFamily: MONO } }, String(request.device.user_code || '')),
            h(Button, {
              key: 'cp', size: 'xs', icon: 'copy',
              onClick: function () { copyText(String(request.device.user_code || '')).then(function (done) { if (done) setError('代码已复制'); }) },
            }, '复制'),
          ]),
          h('div', { key: 'u', style: { fontSize: 10, color: C.text2 } }, String(request.device.verification_uri || 'https://github.com/login/device')),
          h('div', { key: 'w', style: { fontSize: 10, color: C.brand } }, '等待浏览器授权中…授权完成后此窗口会自动继续。'),
        ]) : fields.map(function (field) {
          return h('label', { key: field.key, style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: C.text2 } }, [
            h('span', { key: 'l' }, String(field.label || field.key)),
            h('input', {
              key: 'i', type: field.type === 'password' ? 'password' : 'text', autoFocus: true,
              value: values[field.key] || '', placeholder: String(field.placeholder || ''),
              spellCheck: false, autoComplete: 'off',
              onChange: function (event) { setValues(Object.assign({}, values, { [field.key]: event.target.value })) },
              onKeyDown: function (event) { if (event.key === 'Enter') submit() },
              style: { height: 30, padding: '0 9px', fontSize: 12, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, outline: 'none' },
            }),
          ])
        }),
        error === '' ? null : h('div', { key: 'e', role: 'alert', style: { fontSize: 11, color: C.err } }, error),
        h('div', { key: 'note', style: { fontSize: 9.5, color: C.text2 } }, '凭据只用于本次调用，不保存；取消会终止本次调用。'),
        h('div', { key: 'ops', style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } }, [
          h(Button, { key: 'cancel', size: 'xs', onClick: cancel, disabled: busy }, '取消'),
          request.device
            ? h(Button, {
                key: 'open', size: 'xs', variant: 'primary',
                onClick: function () { window.open(String(request.device.verification_uri || 'https://github.com/login/device'), '_blank', 'noopener') },
              }, '打开授权页')
            : h(Button, { key: 'ok', size: 'xs', variant: 'primary', onClick: submit, disabled: busy }, busy ? '提交中…' : '继续'),
        ]),
      ]))
    }

    function CustomCredentialsCard(props) {
      const [fields, setFields] = useState([
        { key: 'FLOWERCLAW_MCP_KEY', label: 'Flowerclaw MCP 密钥' },
        { key: 'FLOWERCLAW_USERNAME', label: 'Flowerclaw 账号' },
        { key: 'FLOWERCLAW_PASSWORD', label: 'Flowerclaw 密码' },
      ])
      const [presence, setPresence] = useState({})
      const [draft, setDraft] = useState({})
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')

      useEffect(function () {
        fetch(BASE + '/credentials/custom', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            const next = {}
            for (const item of (body && body.keys) || []) next[item.key] = item.present === true
            setPresence(next)
            if (body && Array.isArray(body.keys) && body.keys.length > 0) {
              setFields(body.keys.map(function (item) { return { key: item.key, label: item.label || item.key } }))
            }
          })
          .catch(function () { /* 保留空状态 */ })
      }, [])

      function save() {
        const entries = {}
        for (const key of Object.keys(draft)) if (String(draft[key] || '') !== '') entries[key] = String(draft[key])
        if (Object.keys(entries).length === 0) { setMessage('没有填写新值'); return }
        setBusy(true); setMessage('')
        fetch(BASE + '/credentials', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ entries: entries }),
        })
          .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body } }) })
          .then(function (result) {
            if (!result.ok || result.body.ok === false) throw new Error(String((result.body && result.body.error) || '保存失败'))
            const next = Object.assign({}, presence)
            for (const key of Object.keys(entries)) next[key] = true
            setPresence(next)
            setDraft({})
            setMessage('已保存（值不回显）')
          })
          .catch(function (cause) { setMessage(cause && cause.message ? cause.message : '保存失败') })
          .then(function () { setBusy(false) })
      }

      return h('div', { style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 7 } }, [
        h('div', { key: 't', style: { display: 'flex', alignItems: 'center', gap: 6 } }, [
          h('span', { key: 'n', style: { fontSize: 12, fontWeight: 600 } }, '自定义凭据（MCP / 账号）'),
          h(Chip, { key: 'c', text: '0600 凭据文件', color: C.text2 }),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'b', size: 'xs', variant: 'primary', disabled: busy, onClick: save }, busy ? '保存中' : '保存'),
        ]),
        h('div', { key: 'keys', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6 } }, fields.map(function (item) {
          return h('div', { key: item.key, style: { display: 'flex', flexDirection: 'column', gap: 3 } }, [
            h('div', { key: 'l', style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: C.text2 } }, [
              h('span', { key: 'n' }, item.label),
              h('span', { key: 'p', style: { color: presence[item.key] ? C.ok : C.idle } }, presence[item.key] ? '已保存' : '未填写'),
            ]),
            h('input', {
              key: 'i', type: 'password', value: draft[item.key] || '', placeholder: '输入' + item.label + '后保存（不回显）', spellCheck: false, autoComplete: 'off',
              autoFocus: props.focusKey === item.key,
              onChange: function (event) { setDraft(Object.assign({}, draft, { [item.key]: event.target.value })) },
              style: { height: 24, padding: '0 8px', fontSize: 11, border: '1px solid ' + (props.focusKey === item.key ? C.brand : S.hairline), borderRadius: 6, background: S.row, color: C.text, outline: 'none' },
            }),
          ])
        })),
        message === '' ? null : h('div', { key: 'm', style: { fontSize: 10, color: message.indexOf('失败') >= 0 || message.indexOf('没有') >= 0 ? C.err : C.text2 } }, message),
      ])
    }

    function EnvPanel(props) {
      const seed = props && props.data ? props.data : null
      const [data, setData] = useState(seed)
      const [loading, setLoading] = useState(seed === null)
      const [query, setQuery] = useState('')
      const [open, setOpen] = useState(props && props.initialOpen ? props.initialOpen : {})

      const load = useCallback(function () {
        setLoading(true)
        fetch(BASE + '/env', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setData(body) })
          .catch(function () { /* 保留旧数据 */ })
          .then(function () { setLoading(false) })
      }, [])

      useEffect(function () { if (seed === null) load() }, [seed, load])

      const vendors = data && Array.isArray(data.vendors) ? data.vendors : []
      const counts = data && data.counts ? data.counts : { vendors: 0, with_files: 0, env_present: 0 }
      const needle = String(query || '').trim().toLowerCase()
      const visible = vendors.filter(function (vendor) {
        if (needle === '') return true
        const haystack = [vendor.name, vendor.id].concat(
          vendor.files.map(function (file) { return file.path }),
          vendor.env.map(function (item) { return item.key }),
        ).join(' ').toLowerCase()
        return haystack.indexOf(needle) >= 0
      })
      const CATEGORY_LABELS = { cloud: '云厂商', vcs: '版本控制', collab: '协作办公', devops: '基础设施', storage: '存储' }

      function toggle(id) { setOpen(Object.assign({}, open, { [id]: !open[id] })) }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, [
        h(CustomCredentialsCard, { key: 'custom-creds', focusKey: props.focusKey || '' }),
        h(LeasePanel, { key: 'leases' }),
        h(ProfilePanel, { key: 'profiles', storeData: props && props.storeData ? props.storeData : null }),
        h(ExecPanel, {
          key: 'exec',
          templatesData: props && props.templatesData ? props.templatesData : null,
          profiles: props && props.storeData && Array.isArray(props.storeData.profiles) ? props.storeData.profiles : [],
        }),
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('span', { key: 'c1', style: { fontSize: 11, color: C.text2 } }, String(counts.vendors) + ' 家厂商'),
          h('span', { key: 'c2', style: { fontSize: 11, color: C.text2 } }, '· 有配置文件 ' + String(counts.with_files) + ' 家'),
          h('span', { key: 'c3', style: { fontSize: 11, color: counts.env_present > 0 ? C.ok : C.text2 } }, '· 环境变量已设置 ' + String(counts.env_present) + ' 个'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', onClick: load, disabled: loading }, loading ? '扫描中' : '重新扫描'),
        ]),
        h('div', { key: 'q', style: { display: 'flex', gap: 6, alignItems: 'center' } }, [
          h(SearchBox, { key: 'i', value: query, placeholder: '搜索厂商 / 变量名 / 路径', onChange: setQuery }),
        ]),
        visible.length === 0
          ? h(EmptyState, { key: 'e', icon: 'gear', text: loading ? '正在扫描本机配置…' : '没有匹配的厂商' })
          : h('div', { key: 'list', style: { border: '1px solid ' + S.hairline, borderRadius: 12, overflow: 'hidden', background: S.row } },
              visible.map(function (vendor) {
                const fileCount = vendor.files.filter(function (file) { return file.exists }).length
                const envPresent = vendor.env.filter(function (item) { return item.present && !item.empty }).length
                const envEmpty = vendor.env.filter(function (item) { return item.present && item.empty }).length
                const profiles = vendor.files.reduce(function (sum, file) { return sum + (file.profiles ? file.profiles.length : 0) }, 0)
                const expanded = open[vendor.id] === true
                return h('div', { key: vendor.id, style: { borderBottom: '1px solid ' + S.hairline } }, [
                  h('div', {
                    key: 'row',
                    style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', cursor: 'pointer' },
                    onClick: function () { toggle(vendor.id) },
                  }, [
                    h('span', { key: 'dot', style: { width: 6, height: 6, borderRadius: 999, background: fileCount + envPresent > 0 ? C.ok : C.idle } }),
                    h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600, minWidth: 90 } }, String(vendor.name)),
                    h(Chip, { key: 'cat', text: CATEGORY_LABELS[vendor.category] || vendor.category, color: C.text2 }),
                    h('span', { key: 'f', style: { fontSize: 10.5, color: fileCount > 0 ? C.text : C.text2 } }, '文件 ' + String(fileCount) + '/' + String(vendor.files.length)),
                    profiles > 0 ? h('span', { key: 'p', style: { fontSize: 10.5, color: C.text2 } }, 'profiles ' + String(profiles)) : null,
                    envPresent > 0 ? h('span', { key: 'e', style: { fontSize: 10.5, color: C.ok } }, '变量 ' + String(envPresent)) : null,
                    envEmpty > 0 ? h('span', { key: 'ee', style: { fontSize: 10.5, color: C.warn } }, '空 ' + String(envEmpty)) : null,
                    h('span', { key: 's', style: { flex: '1 1 auto' } }),
                    h(Icon, { key: 'c', name: 'chevron', size: 12 }),
                  ]),
                  expanded ? h('div', { key: 'detail', style: { padding: '0 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
                    vendor.files.length === 0 ? null : h('div', { key: 'files', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
                      vendor.files.map(function (file) {
                        return h('div', { key: file.path, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: C.text2, flexWrap: 'wrap' } }, [
                          h('span', { key: 'd', style: { width: 5, height: 5, borderRadius: 999, background: file.exists ? C.ok : C.idle } }),
                          h('span', { key: 'l', style: { minWidth: 90 } }, String(file.label)),
                          h('code', { key: 'p', style: { fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 } }, String(file.path)),
                          file.exists ? null : h('span', { key: 'x', style: { color: C.idle } }, '不存在'),
                          file.bytes > 0 ? h('span', { key: 'b', style: { color: C.text2 } }, String(Math.round(file.bytes / 1024)) + ' KB') : null,
                          file.profiles && file.profiles.length > 0 ? h('span', { key: 'pr', style: { color: C.text } }, file.profiles.join(' · ')) : null,
                          file.note ? h('span', { key: 'n', style: { color: C.warn } }, String(file.note)) : null,
                        ])
                      })),
                    vendor.env.length === 0 ? null : h('div', { key: 'env', style: { borderTop: '1px solid ' + S.hairline, paddingTop: 5, display: 'flex', flexDirection: 'column', gap: 2 } },
                      vendor.env.map(function (item) {
                        return h('div', { key: item.key, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontFamily: MONO, color: C.text2 } }, [
                          h('span', { key: 'k', title: withZh(item.key, item.label), style: { minWidth: 220, color: item.present ? C.text : C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, withZh(item.key, item.label)),
                          h('span', { key: 'v', style: { color: item.present ? (item.empty ? C.warn : C.ok) : C.idle } }, item.present ? (item.empty ? '空值' : '已设置 · ••••') : '未设置'),
                        ])
                      })),
                  ]) : null,
                ])
              })),
        h('div', { key: 'note', style: { fontSize: 10, color: C.text2 } }, '只读发现：只显示文件存在性、profile 名与变量名；值不读取、不返回、不落盘。'),
      ])
    }

    /** 云厂商闭环（M8）：安装 → 登录 → 验证 → 档案 → 就绪。 */
    function VendorsPanel(props) {
      const seed = props && props.data ? props.data : null
      const [data, setData] = useState(seed)
      const [loading, setLoading] = useState(seed === null)
      const [verifying, setVerifying] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [formFor, setFormFor] = useState('')
      const [draft, setDraft] = useState({})
      const [saving, setSaving] = useState(false)
      const [actions, setActions] = useState([])
      const refreshed = useRef({})

      const loadActions = useCallback(function () {
        return fetch(BASE + '/actions', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) return
            setActions(Array.isArray(body.actions) ? body.actions : [])
            for (const action of body.actions || []) {
              if (action.status === 'ok' && refreshed.current[action.id] !== true) {
                refreshed.current[action.id] = true
                load(false)
              }
            }
          })
          .catch(function () { /* 保留旧状态 */ })
      }, [])

      useEffect(function () {
        loadActions()
        const timer = setInterval(loadActions, 2500)
        return function () { clearInterval(timer) }
      }, [loadActions])

      function startAction(vendor, kind) {
        setNotice(''); setError('')
        fetch(BASE + '/actions/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ vendor: vendor, kind: kind, confirm: true }),
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok) throw new Error(String((result.body && result.body.error) || '启动失败'))
            setNotice(String(result.body.note || '已开始'))
            loadActions()
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '启动失败') })
      }

      const load = useCallback(function (refresh) {
        setLoading(true); setError('')
        fetch(BASE + '/vendors/flow' + (refresh === true ? '?refresh=1' : ''), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error((body && body.error) || '读取失败')
            setData(body)
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '读取失败') })
          .then(function () { setLoading(false) })
      }, [])

      useEffect(function () { if (seed === null) load(false) }, [seed, load])

      function verify(id) {
        setVerifying(id); setError('')
        fetch(BASE + '/vendors/flow?refresh=1', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setData(body); else throw new Error((body && body.error) || '验证失败') })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '验证失败') })
          .then(function () { setVerifying('') })
      }

      function saveProfile(vendor) {
        const values = {}
        for (const item of vendor.keys || []) {
          const value = String(draft[item.key] || '').trim()
          if (value !== '') values[item.key] = value
        }
        if (Object.keys(values).length === 0) { setNotice('没有填写新值（留空表示不修改）'); return }
        setSaving(true); setError(''); setNotice('')
        fetch(BASE + '/credentials/profile', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'save', profile: vendor.profile_id, values: values }),
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '保存失败')
            setNotice('已保存到 ' + vendor.profile_id + '（值不回显）')
            setDraft({})
            load(false)
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '保存失败') })
          .then(function () { setSaving(false) })
      }

      function clearProfile(vendor) {
        const keys = (vendor.keys || []).map(function (item) { return item.key })
        if (keys.length === 0) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('清除 ' + vendor.profile_id + ' 的全部变量？')) return
        setSaving(true); setError(''); setNotice('')
        fetch(BASE + '/credentials/profile', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'clear_keys', profile: vendor.profile_id, keys: keys }),
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '清除失败')
            setNotice('已清除 ' + vendor.profile_id)
            load(false)
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '清除失败') })
          .then(function () { setSaving(false) })
      }

      const vendors = data && Array.isArray(data.vendors) ? data.vendors : []
      const counts = data && data.counts ? data.counts : { total: 0, installed: 0, authenticated: 0, ready: 0, profiles: 0 }
      const PHASE = {
        absent: { text: '未安装', color: C.idle },
        installed: { text: '已装 · 未登录', color: C.warn },
        needs_login: { text: '待登录', color: C.warn },
        authenticated: { text: '已登录', color: C.brand },
        ready: { text: '就绪', color: C.ok },
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, [
        h('div', { key: 'hd', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('span', { key: 'c', style: { fontSize: 11, color: C.text2 } }, String(counts.total) + ' 家 · 已装 ' + String(counts.installed) + ' · 已登录 ' + String(counts.authenticated) + ' · 就绪 ' + String(counts.ready) + ' · 档案 ' + String(counts.profiles)),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', disabled: loading, onClick: function () { load(true) } }, loading ? '检查中' : '重新检查'),
        ]),
        error === '' ? null : h('div', { key: 'e', role: 'alert', style: { fontSize: 10.5, color: C.err } }, error),
        notice === '' ? null : h('div', { key: 'n', role: 'status', style: { fontSize: 10.5, color: C.ok } }, notice),
        h('div', { key: 'list', style: { border: '1px solid ' + S.hairline, borderRadius: 12, overflow: 'hidden', background: S.row } },
          vendors.map(function (vendor) {
            const phase = PHASE[vendor.phase] || PHASE.absent
            const fields = vendor.identity || {}
            const bits = [fields.account, fields.user, fields.subscription].filter(function (value) { return typeof value === 'string' && value !== '' })
            const isOpen = formFor === vendor.id
            const step = vendor.phase === 'absent' ? 1 : (vendor.phase === 'installed' || vendor.phase === 'needs_login' ? 2 : (vendor.phase === 'authenticated' ? 3 : 4))
            const action = actions.filter(function (item) { return item.vendor === vendor.id }).slice(-1)[0] || null
            return h('div', { key: vendor.id, style: { borderBottom: '1px solid ' + S.hairline } }, [
              h('div', { key: 'row', style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', flexWrap: 'wrap' } }, [
                h('span', { key: 'st', style: { fontSize: 9.5, fontFamily: MONO, color: C.text2, width: 34 } }, '0' + String(step)),
                h('span', { key: 'd', style: { width: 6, height: 6, borderRadius: 999, background: phase.color } }),
                h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600, minWidth: 96 } }, withZh(vendor.label, vendor.label_zh)),
                h(Chip, { key: 'p', text: phase.text, color: phase.color }),
                bits.length === 0
                  ? h('span', { key: 'x', style: { fontSize: 10.5, color: C.text2, flex: '1 1 160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(vendor.identity_error || vendor.note || ''))
                  : h('span', { key: 'f', title: fields.arn || '', style: { fontSize: 11, fontFamily: MONO, color: C.text, flex: '1 1 200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, bits.slice(0, 2).join(' · ')),
                vendor.profile_ready ? h(Chip, { key: 'pr', text: '档案就绪', color: C.ok }) : null,
                vendor.phase === 'absent' ? h(Button, {
                  key: 'inst', size: 'xs', variant: 'primary',
                  onClick: function () { startAction(vendor.id, 'install') },
                }, '安装') : null,
                vendor.phase === 'absent' ? h(Button, {
                  key: 'instc', size: 'xs', icon: 'copy',
                  onClick: function () { copyText(String(vendor.instructions.install || '')).then(function (done) { if (done) setNotice('安装命令已复制') }) },
                }, '复制') : null,
                vendor.phase === 'installed' || vendor.phase === 'needs_login' ? h(Button, {
                  key: 'auth', size: 'xs', variant: 'primary',
                  onClick: function () { startAction(vendor.id, 'login') },
                }, '登录') : null,
                vendor.phase === 'installed' || vendor.phase === 'needs_login' ? h(Button, {
                  key: 'authc', size: 'xs', icon: 'copy',
                  onClick: function () { copyText(String(vendor.instructions.auth || '')).then(function (done) { if (done) setNotice('登录命令已复制') }) },
                }, '复制') : null,
                vendor.phase === 'authenticated' || vendor.phase === 'ready' ? h(Button, {
                  key: 'v', size: 'xs', variant: 'primary', disabled: verifying === vendor.id,
                  onClick: function () { verify(vendor.id) },
                }, verifying === vendor.id ? '验证中…' : '验证身份') : null,
                h(Button, { key: 'cfg', size: 'xs', onClick: function () { setFormFor(isOpen ? '' : vendor.id) } }, isOpen ? '收起档案' : '配置档案'),
                String(vendor.instructions.docs || '') === '' ? null : h(Button, { key: 'doc', size: 'xs', iconOnly: true, icon: 'open', title: '打开官方文档', onClick: function () { openUrl(String(vendor.instructions.docs)) } }),
              ]),
              action === null ? null : h(ActionProgress, { key: 'act', action: action }),
              isOpen ? h('div', { key: 'form', style: { padding: '2px 10px 10px', display: 'flex', flexDirection: 'column', gap: 7, background: S.panel, borderTop: '1px solid ' + S.hairline } }, [
                h('div', { key: 'hint', style: { fontSize: 10, color: C.text2 } }, '写入 ' + vendor.profile_id + ' · 留空不修改 · 已配置的键会标出来'),
                h('div', { key: 'keys', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 7 } },
                  (vendor.keys || []).map(function (item) {
                    return h('label', { key: item.key, style: { display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10, color: C.text2 } }, [
                      h('span', { key: 'l', title: withZh(item.key, item.label) }, withZh(item.key, item.label) + (item.present ? ' · 已配置' : (item.optional ? ' · 可选' : ''))),
                      h('input', {
                        key: 'i', type: 'password', autoComplete: 'off', spellCheck: false, 'aria-label': item.key,
                        value: draft[item.key] === undefined ? '' : draft[item.key],
                        placeholder: item.present ? '留空不改' : '输入…',
                        onChange: function (event) {
                          const next = Object.assign({}, draft)
                          next[item.key] = event.target.value
                          setDraft(next)
                        },
                        style: { padding: '4px 7px', fontSize: 11, fontFamily: MONO, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, outline: 'none', width: '100%', boxSizing: 'border-box' },
                      }),
                    ])
                  })),
                (vendor.instructions.config_paths || []).length === 0 ? null : h('div', { key: 'paths', style: { fontSize: 10, color: C.text2, fontFamily: MONO } }, '配置路径：' + vendor.instructions.config_paths.join('  ')),
                h('div', { key: 'ops', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, [
                  h(Button, { key: 'save', size: 'xs', variant: 'primary', disabled: saving, onClick: function () { saveProfile(vendor) } }, saving ? '保存中…' : '保存档案'),
                  h(Button, { key: 'clear', size: 'xs', tone: 'danger', disabled: saving, onClick: function () { clearProfile(vendor) } }, '清除档案'),
                  h(Button, { key: 'close', size: 'xs', onClick: function () { setFormFor('') } }, '关闭'),
                ]),
              ]) : null,
            ])
          })),
        h('div', { key: 'note', style: { fontSize: 10, color: C.text2 } }, (data && data.note) || '配额/账单需要各厂商计费 API 与额外权限，本版本未接入，不展示估算值。'),
      ])
    }

    /** 通讯通道（M7）：就绪度 + 只读连通性验证；不代发消息。 */
    function ChannelsPanel(props) {
      const seed = props && props.data ? props.data : null
      const [data, setData] = useState(seed)
      const [loading, setLoading] = useState(seed === null)
      const [verifying, setVerifying] = useState('')
      const [sending, setSending] = useState('')
      const [events, setEvents] = useState([])
      const [telegram, setTelegram] = useState({ running: false, enabled: false })
      const [busySub, setBusySub] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [formFor, setFormFor] = useState(props && props.initialForm ? String(props.initialForm) : '')
      const [draft, setDraft] = useState({})
      const [savingForm, setSavingForm] = useState(false)

      const load = useCallback(function () {
        setLoading(true)
        fetch(BASE + '/channels', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setData(body); else setError(String((body && body.error) || '读取失败')) })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '读取失败') })
          .then(function () { setLoading(false) })
      }, [])

      useEffect(function () { if (seed === null) load() }, [seed, load])

      function loadEvents() {
        fetch(BASE + '/channels/events', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) return
            setEvents(Array.isArray(body.events) ? body.events.slice(0, 8) : [])
            setTelegram({ running: body.telegram_running === true, enabled: body.telegram_enabled === true })
          })
          .catch(function () { /* 保留旧事件 */ })
      }

      useEffect(function () {
        loadEvents()
        const timer = setInterval(loadEvents, 15000)
        return function () { clearInterval(timer) }
      }, [])

      function sendTest(id) {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('向该通道发送一条固定测试消息？')) return
        setSending(id); setError('')
        fetch(BASE + '/channels/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: id }) })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok) throw new Error(String((result.body && result.body.error) || '发送失败'))
            setNotice('已发送到 ' + String(result.body.target || '目标'))
            loadEvents()
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '发送失败') })
          .then(function () { setSending('') })
      }

      function toggleSubscribe(action) {
        setBusySub(true); setError('')
        fetch(BASE + '/channels/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'telegram', action: action }) })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok) throw new Error(String((result.body && result.body.error) || '订阅操作失败'))
            setTelegram({ running: result.body.telegram_running === true, enabled: result.body.telegram_enabled === true })
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '订阅操作失败') })
          .then(function () { setBusySub(false) })
      }

      function saveChannelForm(channel) {
        const values = {}
        const all = (channel.keys || []).concat(channel.target_keys || [])
        for (const item of all) {
          const value = String(draft[item.key] || '').trim()
          if (value !== '') values[item.key] = value
        }
        if (Object.keys(values).length === 0) { setNotice('没有填写新值（留空表示不修改）'); return }
        setSavingForm(true); setError(''); setNotice('')
        fetch(BASE + '/credentials/profile', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'save', profile: channel.id + ':default', values: values }),
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '保存失败')
            setNotice('已保存到 profile ' + channel.id + ':default（值不回显）')
            setDraft({})
            load()
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '保存失败') })
          .then(function () { setSavingForm(false) })
      }

      function clearChannelTargets(channel) {
        const keys = (channel.target_keys || []).map(function (item) { return item.key })
        if (keys.length === 0) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('清除该通道的测试目标变量？')) return
        setSavingForm(true); setError(''); setNotice('')
        fetch(BASE + '/credentials/profile', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'clear_keys', profile: channel.id + ':default', keys: keys }),
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            if (!result.ok || !result.body || result.body.ok === false) throw new Error((result.body && result.body.error) || '清除失败')
            setNotice('已清除目标变量')
            load()
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '清除失败') })
          .then(function () { setSavingForm(false) })
      }

      function verify(id) {
        setVerifying(id); setError('')
        fetch(BASE + '/channels/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: id }) })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b } }) })
          .then(function (result) {
            const body = result.body || {}
            setData(function (prev) {
              if (prev === null) return prev
              return Object.assign({}, prev, {
                channels: prev.channels.map(function (channel) {
                  if (channel.id !== id) return channel
                  return Object.assign({}, channel, {
                    verified: body.ok === true,
                    identity: body.ok === true ? String(body.identity || '') : '',
                    error: body.ok === true ? '' : String(body.error || '验证失败'),
                    checked_at: new Date().toISOString(),
                  })
                }),
              })
            })
            if (!result.ok) setError(String(body.error || '验证失败'))
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '验证失败') })
          .then(function () { setVerifying('') })
      }

      const channels = data && Array.isArray(data.channels) ? data.channels : []
      const verifiedCount = channels.filter(function (item) { return item.verified }).length
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, [
        h('div', { key: 'hd', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('span', { key: 'c', style: { fontSize: 11, color: C.text2 } }, String(channels.length) + ' 个通道 · 已配置 ' + String(channels.filter(function (item) { return item.configured }).length) + ' · 已验证 ' + String(verifiedCount)),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', disabled: loading, onClick: load }, loading ? '读取中' : '刷新'),
        ]),
        error === '' ? null : h('div', { key: 'e', role: 'alert', style: { fontSize: 10.5, color: C.err } }, error),
        notice === '' ? null : h('div', { key: 'n', role: 'status', style: { fontSize: 10.5, color: C.ok } }, notice),
        h('div', { key: 'list', style: { border: '1px solid ' + S.hairline, borderRadius: 12, overflow: 'hidden', background: S.row } },
          channels.map(function (channel) {
            const phase = channel.verified ? 'verified' : (channel.configured ? 'configured' : (channel.phase === 'partial' ? 'partial' : 'absent'))
            const PHASE = {
              verified: { text: '已验证', color: C.ok },
              configured: { text: '待验证', color: C.brand },
              partial: { text: '部分配置', color: C.warn },
              absent: { text: '未配置', color: C.idle },
            }[phase]
            function field(item, secret) {
              return h('label', { key: item.key, style: { display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10, color: C.text2, minWidth: 0 } }, [
                h('span', { key: 'l', title: withZh(item.key, item.label) }, withZh(item.key, item.label) + (item.present ? ' · 已配置' : (item.optional ? ' · 可选' : ''))),
                h('input', {
                  key: 'i', type: secret ? 'password' : 'text', autoComplete: 'off', spellCheck: false,
                  'aria-label': item.key,
                  value: draft[item.key] === undefined ? '' : draft[item.key],
                  placeholder: item.present ? '留空不改' : '输入…',
                  onChange: function (event) {
                    const next = Object.assign({}, draft)
                    next[item.key] = event.target.value
                    setDraft(next)
                  },
                  style: { padding: '4px 7px', fontSize: 11, fontFamily: MONO, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, outline: 'none', width: '100%', boxSizing: 'border-box' },
                }),
              ])
            }
            const form = formFor === channel.id ? h('div', { key: 'form', style: { padding: '2px 10px 10px', display: 'flex', flexDirection: 'column', gap: 7, background: S.panel, borderTop: '1px solid ' + S.hairline } }, [
              h('div', { key: 'hint', style: { fontSize: 10, color: C.text2 } }, '写入 profile ' + channel.id + ':default · 留空表示不修改 · 值只进 0600 文件，不回显'),
              h('div', { key: 'cred-h', style: { fontSize: 10.5, fontWeight: 600 } }, '凭据变量'),
              h('div', { key: 'cred', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 7 } },
                (channel.keys || []).map(function (item) { return field(item, true) })),
              (channel.target_keys || []).length === 0 ? null : h('div', { key: 'target-h', style: { fontSize: 10.5, fontWeight: 600 } }, '测试消息目标'),
              (channel.target_keys || []).length === 0 ? null : h('div', { key: 'target', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 7 } },
                channel.target_keys.map(function (item) { return field(item, false) })),
              h('div', { key: 'ops', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, [
                h(Button, { key: 'save', size: 'xs', variant: 'primary', disabled: savingForm, onClick: function () { saveChannelForm(channel) } }, savingForm ? '保存中…' : '保存'),
                (channel.target_keys || []).length === 0 ? null : h(Button, { key: 'clear', size: 'xs', tone: 'danger', disabled: savingForm, onClick: function () { clearChannelTargets(channel) } }, '清除目标'),
                h(Button, { key: 'close', size: 'xs', onClick: function () { setFormFor('') } }, '关闭'),
              ]),
            ]) : null
            return h('div', { key: channel.id, style: { borderBottom: '1px solid ' + S.hairline } }, [
              h('div', { key: 'row', style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', flexWrap: 'wrap' } }, [
                h('span', { key: 'd', style: { width: 6, height: 6, borderRadius: 999, background: channel.verified ? C.ok : (channel.configured ? C.brand : C.idle) } }),
                h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600, minWidth: 84 } }, String(channel.name)),
                h(Chip, { key: 'p', text: PHASE.text, color: PHASE.color }),
                h('span', { key: 'k', style: { fontSize: 10.5, color: C.text2, flex: '1 1 200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                  channel.verified ? String(channel.identity || '已连通') : (channel.missing && channel.missing.length > 0 ? '缺：' + channel.missing.join(' · ') : String(channel.kind))),
                h(Chip, {
                  key: 'tg',
                  text: channel.target_ready ? '目标就绪' : '缺目标' + (channel.target_missing && channel.target_missing.length > 0 ? '：' + channel.target_missing[0] : ''),
                  color: channel.target_ready ? C.ok : C.idle,
                }),
                channel.error ? h('span', { key: 'err', title: channel.error, style: { fontSize: 10, color: C.err, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, channel.error) : null,
                channel.id === 'telegram' ? h(Button, {
                  key: 'sub', size: 'xs', disabled: busySub,
                  onClick: function () { toggleSubscribe(telegram.enabled ? 'stop' : 'start') },
                }, telegram.enabled ? '停止订阅' : '订阅事件') : null,
                h(Button, {
                  key: 'send', size: 'xs', disabled: !channel.configured || !channel.target_ready || sending === channel.id,
                  onClick: function () { sendTest(channel.id) },
                }, sending === channel.id ? '发送中…' : '测试消息'),
                h(Button, { key: 'cfg', size: 'xs', onClick: function () { setFormFor(formFor === channel.id ? '' : channel.id) } }, formFor === channel.id ? '收起配置' : '目标/凭据'),
                String(channel.admin_url || '') === '' ? null : h(Button, { key: 'a', size: 'xs', iconOnly: true, icon: 'open', title: '打开配置页', onClick: function () { openUrl(String(channel.admin_url)) } }),
                h(Button, {
                  key: 'v', size: 'xs', variant: channel.configured ? 'primary' : 'secondary', disabled: !channel.configured || verifying === channel.id,
                  onClick: function () { verify(channel.id) },
                }, verifying === channel.id ? '验证中…' : (channel.verified ? '重新验证' : '验证')),
              ]),
              form,
            ])
          })),
        h('div', { key: 'events-head', style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 } }, [
          h('span', { key: 't', style: { fontSize: 12, fontWeight: 600 } }, '最近事件'),
          h('span', { key: 'c', style: { fontSize: 10.5, color: C.text2 } }, String(events.length) + ' 条 · Telegram ' + (telegram.running ? '订阅中' : (telegram.enabled ? '已启用未运行' : '未订阅'))),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          data && data.event_url ? h(Button, {
            key: 'copy', size: 'xs', icon: 'copy', title: '复制飞书事件回调地址',
            onClick: function () { copyText(String(data.event_url) + 'feishu').then(function (done) { if (done) setNotice('已复制飞书事件地址（在开放平台事件订阅里填）') }) },
          }, '飞书事件地址') : null,
        ]),
        events.length === 0
          ? h('div', { key: 'ev-empty', style: { fontSize: 10.5, color: C.text2 } }, '还没有事件：飞书把事件地址填到开放平台；Telegram 点「订阅事件」后会自动拉取。')
          : h('div', { key: 'ev-list', style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, overflow: 'hidden' } },
              events.map(function (event, index) {
                return h('div', { key: index, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid ' + S.hairline, fontSize: 10.5, color: C.text2 } }, [
                  h('span', { key: 'ch', style: { color: C.text, minWidth: 68 } }, String(event.channel || '')),
                  h('span', { key: 'ti', style: { color: C.text2, minWidth: 60 } }, shortTime(event.at)),
                  h('span', { key: 'tx', title: String(event.text || ''), style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(event.text || '（无文本）')),
                ])
              })),
        h('div', { key: 'note', style: { fontSize: 10, color: C.text2 } }, (data && data.note) || '只验证连通性；发送消息请让 agent 走 MCP/CLI 并审批。'),
      ])
    }

    /** 预收录专家 Prompt 卡片：复制即可在新会话复用。 */
    function ExpertPromptCard(props) {
      const expert = props.expert || {}
      const [open, setOpen] = useState(false)
      const [hover, hoverProps] = useHover()
      const tags = expert.tags_display || expert.tags || []
      return h('div', Object.assign({ style: { position: 'relative' } }, hoverProps), [
        h('div', {
          key: 'card',
          style: {
            border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel,
            padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 7,
            minHeight: 104, boxSizing: 'border-box',
          },
        }, [
        h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } }, [
          h('div', {
            key: 'avatar',
            style: {
              width: 26, height: 26, borderRadius: 7, flex: '0 0 auto',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: C.layer, border: '1px solid ' + C.border,
              fontSize: 12, fontWeight: 600, color: C.brand,
            },
          }, String(expert.name || '角').slice(0, 1)),
          h('div', { key: 'names', style: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: '1 1 auto' } }, [
            h('span', { key: 'n', title: String(expert.name || ''), style: { fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(expert.name || '')),
            h('span', { key: 't', title: String(expert.tagline || ''), style: { fontSize: 10, color: C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(expert.tagline || '')),
          ]),
        ]),
        h('div', { key: 'tags', style: { display: 'flex', gap: 4, flexWrap: 'nowrap', overflow: 'hidden', minHeight: 18 } },
          tags.slice(0, 2).map(function (tag) { return h(Chip, { key: String(tag), text: String(tag), color: C.text2 }) })
            .concat(tags.length > 2 ? [h('span', { key: 'more', style: { fontSize: 9.5, color: C.text2, lineHeight: '18px' } }, '+' + String(tags.length - 2))] : [])),
        h('div', { key: 'ops', style: { display: 'flex', gap: 5, alignItems: 'center', marginTop: 'auto' } }, [
          h(Button, {
            key: 'activate', size: 'xs', variant: 'primary',
            onClick: function () { if (typeof props.onActivate === 'function') props.onActivate(expert) },
          }, '激活'),
          h(Button, {
            key: 'copy', size: 'xs', iconOnly: true, icon: 'copy', title: '复制 Prompt',
            onClick: function () { copyText(String(expert.prompt || '')).then(function (done) { if (done && typeof props.onCopied === 'function') props.onCopied('Prompt 已复制') }) },
          }),
          h(Button, { key: 'show', size: 'xs', variant: 'ghost', onClick: function () { setOpen(!open) } }, open ? '收起' : '预览'),
        ]),
        open ? h('pre', { key: 'p', style: { margin: 0, padding: 8, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 6, fontSize: 10, lineHeight: '15px', color: C.text2, whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto' } }, String(expert.prompt || '')) : null,
        expert.source ? h('div', { key: 'src', title: String(expert.source.url || ''), style: { fontSize: 9, color: C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(expert.source.name || '') + ' · ' + String(expert.source.license || '')) : null,
        ]),
        expert.description ? h('div', {
          key: 'tip', role: 'tooltip',
          style: {
            display: hover ? 'block' : 'none',
            position: 'absolute', left: 0, right: 0, top: 'calc(100% + 4px)', zIndex: 30,
            padding: '7px 9px', borderRadius: 8,
            background: S.panel, border: '1px solid ' + C.border2,
            boxShadow: '0 6px 16px rgba(0,0,0,0.10)',
            fontSize: 10.5, lineHeight: '16px', color: C.text2,
            whiteSpace: 'normal', wordBreak: 'break-word', pointerEvents: 'none',
          },
        }, String(expert.description)) : null,
      ])
    }

    /** 动作进度：有百分比就画进度条，没有就明确「进度未知」+ 已运行时长。 */
    function ActionProgress(props) {
      const action = props.action || {}
      const percent = typeof action.percent === 'number' ? action.percent : null
      const elapsed = Math.max(0, Math.round((action.elapsed_ms || 0) / 1000))
      const done = action.status === 'ok'
      const failed = action.status === 'failed' || action.status === 'timeout'
      const last = String(action.log || '').split(/\r?\n/).filter(Boolean).slice(-1)[0] || ''
      const label = done ? '完成' : (failed ? (action.phase || '失败') : (action.phase || '运行中'))
      return h('div', { style: { marginTop: 6, padding: '6px 8px', border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, display: 'flex', flexDirection: 'column', gap: 4 } }, [
        h('div', { key: 'bar', style: { height: 5, borderRadius: 999, background: C.border, overflow: 'hidden' } },
          h('div', {
            key: 'fill',
            style: {
              height: '100%',
              width: percent === null ? '100%' : String(percent) + '%',
              opacity: percent === null && !done ? 0.35 : 1,
              borderRadius: 999,
              background: failed ? C.err : (done ? C.ok : C.brand),
              transition: 'width 400ms ease',
            },
          })),
        h('div', { key: 'meta', style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: failed ? C.err : C.text2, flexWrap: 'wrap' } }, [
          h('span', { key: 'l' }, label + ' · ' + (percent === null ? '进度未知（安装器不输出百分比）' : String(percent) + '%') + ' · 已运行 ' + String(elapsed) + 's'),
          action.exit_code !== null && action.exit_code !== undefined ? h('span', { key: 'e', style: { fontFamily: MONO } }, '退出码 ' + String(action.exit_code)) : null,
        ]),
        last === '' ? null : h('div', { key: 'last', title: last, style: { fontSize: 10, color: C.text2, fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, last),
      ])
    }

    /** 依赖库（M1 只读）：版本 / 路径 / 状态 / 是否受管。 */
    function OfficePanel(props) {
      const seed = props && props.data ? props.data : null
      const [data, setData] = useState(seed)
      const [loading, setLoading] = useState(seed === null)
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('')
      const [engineId, setEngineId] = useState('')
      const [templateId, setTemplateId] = useState('project-tasks')
      const [schema, setSchema] = useState(props.initialSchema || null)
      const [error, setError] = useState('')
      const schemaSeq = useRef(0)
      const [nativeTables, setNativeTables] = useState(props.initialNative || [])
      const [nativeTable, setNativeTable] = useState(props.initialNativeTable || null)
      const [nativeTemplate, setNativeTemplate] = useState('project-tasks')
      const [nativeView, setNativeView] = useState('grid')
      const [nativeBusy, setNativeBusy] = useState(false)
      const [nativeError, setNativeError] = useState('')
      const [dropConfirm, setDropConfirm] = useState(false)
      const [fieldDraftOpen, setFieldDraftOpen] = useState(false)
      const [fieldLabel, setFieldLabel] = useState('')
      const [fieldType, setFieldType] = useState('text')
      const [fieldOptions, setFieldOptions] = useState('')
      const [importing, setImporting] = useState(false)
      const [importMessage, setImportMessage] = useState('')
      const nativeFileRef = useRef(null)
      const [filters, setFilters] = useState([])
      const [filterField, setFilterField] = useState('')
      const [filterOp, setFilterOp] = useState('eq')
      const [filterValue, setFilterValue] = useState('')
      const [sortField, setSortField] = useState('')
      const [sortDir, setSortDir] = useState('asc')
      const [viewMessage, setViewMessage] = useState('')
      const [fieldLinkTable, setFieldLinkTable] = useState('')
      const [linkData, setLinkData] = useState({})
      const [csvDraft, setCsvDraft] = useState(null)
      const [csvMapping, setCsvMapping] = useState({})
      const [queryResult, setQueryResult] = useState(null)
      const [querySize, setQuerySize] = useState(50)
      const querySeq = useRef(0)
      const [fieldLinkField, setFieldLinkField] = useState('')
      const [viewDraftOpen, setViewDraftOpen] = useState(false)
      const [viewName, setViewName] = useState('')
      const [viewType, setViewType] = useState('grid')
      const [viewGroupBy, setViewGroupBy] = useState('')
      const [viewDateField, setViewDateField] = useState('')
      const [aggOpen, setAggOpen] = useState(false)
      const [aggGroupBy, setAggGroupBy] = useState('')
      const [aggField, setAggField] = useState('')
      const [aggOp, setAggOp] = useState('count')
      const [aggResult, setAggResult] = useState(null)
      const [backups, setBackups] = useState([])
      const [backupName, setBackupName] = useState('')
      const [maintenanceMsg, setMaintenanceMsg] = useState('')
      const [selectedIds, setSelectedIds] = useState([])
      const [formulaMsg, setFormulaMsg] = useState('')

      useEffect(function () {
        if (seed !== null) return
        setLoading(true)
        fetch(BASE + '/office', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setData(body) })
          .catch(function () { setError('智能表目录读取失败') })
          .then(function () { setLoading(false) })
      }, [])

      useEffect(function () {
        if (data === null) return
        const seq = ++schemaSeq.current
        fetch(BASE + '/office/schema?templateId=' + encodeURIComponent(templateId) + '&engineId=' + encodeURIComponent(engineId), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (seq !== schemaSeq.current) return
            if (body && body.ok === true) setSchema(body.schema)
            else setError(String((body && body.error) || 'schema 生成失败'))
          })
          .catch(function () { if (seq === schemaSeq.current && schema === null) setError('schema 生成失败') })
      }, [templateId, engineId, data === null])

      useEffect(function () {
        if (Array.isArray(props.initialNative) && props.initialNative.length > 0) return
        fetch(BASE + '/office/native', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok === true) setNativeTables(body.tables || []) })
          .catch(function () { /* 保留空列表 */ })
        loadBackups()
      }, [])

      useEffect(function () {
        if (nativeTable === null) return
        const ids = Array.from(new Set((nativeTable.fields || []).filter(function (field) { return (field.type === 'link' || field.type === 'multilink') && field.link_table }).map(function (field) { return field.link_table })))
        for (const id of ids) {
          fetch(BASE + '/office/native/tables/' + encodeURIComponent(id), { cache: 'no-store' })
            .then(function (r) { return r.json() })
            .then(function (body) {
              if (body && body.ok === true) setLinkData(function (prev) { return Object.assign({}, prev, { [id]: body.table }) })
            })
            .catch(function () { /* 目标表读取失败时保留空选项 */ })
        }
      }, [nativeTable && nativeTable.id, nativeTable === null ? '' : nativeTable.fields.filter(function (field) { return field.type === 'link' }).map(function (field) { return field.link_table }).join(',')])

      useEffect(function () {
        if (nativeTable === null) return
        const seq = ++querySeq.current
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/query', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filters: filters, sort: sortField === '' ? null : { field: sortField, dir: sortDir }, page: 1, pageSize: querySize }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { if (seq === querySeq.current && body && body.ok === true) setQueryResult(body) })
          .catch(function () { /* 预览环境无接口 */ })
      }, [nativeTable && nativeTable.id, nativeTable && nativeTable.updated_at, JSON.stringify(filters), sortField, sortDir, querySize])

      function loadNativeQuery(page) {
        if (nativeTable === null) return
        const seq = ++querySeq.current
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/query', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filters: filters, sort: sortField === '' ? null : { field: sortField, dir: sortDir }, page: page, pageSize: querySize }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { if (seq === querySeq.current && body && body.ok === true) setQueryResult(body) })
          .catch(function () { setNativeError('查询失败') })
      }

      function loadLinkTable(id) {
        if (!id) return
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(id), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok === true) setLinkData(function (prev) { return Object.assign({}, prev, { [id]: body.table }) }) })
          .catch(function () { setNativeError('目标表读取失败') })
      }

      function loadNative() {
        fetch(BASE + '/office/native', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok === true) setNativeTables(body.tables || []) })
          .catch(function () { setNativeError('原生表读取失败') })
      }

      function openNative(id) {
        setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(id), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '读取失败'))
            setNativeTable(body.table)
            setNativeView('grid')
            setDropConfirm(false)
            setSelectedIds([])
            const gridView = (body.table.views || []).find(function (item) { return item.type === 'grid' })
            setFilters(gridView && Array.isArray(gridView.filters) ? gridView.filters : [])
            setSortField(gridView && gridView.sort ? gridView.sort.field : '')
            setSortDir(gridView && gridView.sort ? gridView.sort.dir : 'asc')
            setViewMessage('')
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '读取失败') })
      }

      function createNative() {
        if (nativeBusy) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ templateId: nativeTemplate, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '建表失败'))
            setNativeTable(body.table)
            setNativeView('grid')
            setDropConfirm(false)
            loadNative()
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '建表失败') })
          .then(function () { setNativeBusy(false) })
      }

      function addNativeRow() {
        if (nativeTable === null || nativeBusy) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/records', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ values: {}, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '新增失败'))
            setNativeTable(body.table)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '新增失败') })
          .then(function () { setNativeBusy(false) })
      }

      function saveNativeCell(record, field, value) {
        if (nativeTable === null || nativeBusy) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/records/' + encodeURIComponent(record.id), {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ values: { [field.key]: value }, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '保存失败'))
            setNativeTable(body.table)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '保存失败') })
          .then(function () { setNativeBusy(false) })
      }

      function deleteNativeRow(recordId) {
        if (nativeTable === null || nativeBusy) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/records/' + encodeURIComponent(recordId), {
          method: 'DELETE', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '删除失败'))
            setNativeTable(body.table)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '删除失败') })
          .then(function () { setNativeBusy(false) })
      }

      function deleteNativeTable() {
        if (nativeTable === null || nativeBusy) return
        if (dropConfirm !== true) { setDropConfirm(true); return }
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id), {
          method: 'DELETE', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '删除失败'))
            setNativeTable(null)
            setDropConfirm(false)
            loadNative()
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '删除失败') })
          .then(function () { setNativeBusy(false) })
      }

      function addNativeField() {
        if (nativeTable === null || nativeBusy) return
        if (String(fieldLabel).trim() === '') { setNativeError('字段名必填'); return }
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/fields', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ label: fieldLabel, type: fieldType, options: fieldOptions, expression: fieldType === 'formula' ? fieldOptions : undefined, linkTable: (fieldType === 'link' || fieldType === 'multilink' || fieldType === 'reverse') ? fieldLinkTable : undefined, linkField: fieldType === 'reverse' ? fieldLinkField : undefined, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '添加字段失败'))
            setNativeTable(body.table)
            setFieldDraftOpen(false)
            setFieldLabel('')
            setFieldOptions('')
            setFieldLinkTable('')
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '添加字段失败') })
          .then(function () { setNativeBusy(false) })
      }

      function deleteNativeField(key) {
        if (nativeTable === null || nativeBusy) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('删除字段会同时删除该列数据，确认？')) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/fields/' + encodeURIComponent(key), {
          method: 'DELETE', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '删除字段失败'))
            setNativeTable(body.table)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '删除字段失败') })
          .then(function () { setNativeBusy(false) })
      }


      function csvHeaders(text) {
        const source = String(text || '')
        const headers = []
        let cell = ''
        let quoted = false
        for (let i = 0; i < source.length; i += 1) {
          const char = source[i]
          if (quoted) {
            if (char === '"') { if (source[i + 1] === '"') { cell += '"'; i += 1 } else quoted = false } else cell += char
            continue
          }
          if (char === '"') { quoted = true; continue }
          if (char === ',') { headers.push(cell.trim()); cell = ''; continue }
          if (char === '\n' || char === '\r') break
          cell += char
        }
        headers.push(cell.trim())
        return headers.filter(function (item) { return item !== '' })
      }

      function prepareImportFile(event) {
        const file = event.target.files && event.target.files[0]
        if (!file || nativeTable === null) return
        setNativeError(''); setImportMessage('')
        file.text().then(function (text) {
          const headers = csvHeaders(text)
          if (headers.length === 0) { setNativeError('CSV 表头为空'); return }
          const mapping = {}
          for (const header of headers) {
            const found = nativeFields.find(function (field) { return field.type !== 'formula' && (field.label === header || field.key === header) })
            mapping[header] = found ? found.key : ''
          }
          setCsvDraft({ text: text, headers: headers })
          setCsvMapping(mapping)
        }).catch(function () { setNativeError('读取 CSV 失败') })
          .then(function () { if (event.target) event.target.value = '' })
      }

      function confirmCsvImport() {
        if (csvDraft === null || nativeTable === null || importing) return
        setImporting(true); setNativeError(''); setImportMessage('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/import', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ csv: csvDraft.text, mapping: csvMapping, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '导入失败'))
            setNativeTable(body.table)
            setImportMessage('导入 ' + String(body.imported) + ' 行，跳过 ' + String(body.skipped) + ' 行' + (body.errors && body.errors.length ? '（前 ' + String(body.errors.length) + ' 个错误已忽略）' : ''))
            setCsvDraft(null)
            setCsvMapping({})
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '导入失败') })
          .then(function () { setImporting(false) })
      }


      function saveNativeView() {
        if (nativeTable === null || nativeBusy) return
        const view = (nativeTable.views || []).find(function (item) { return item.type === nativeView })
        if (view === undefined) { setViewMessage('当前视图类型没有可保存的视图'); return }
        setNativeBusy(true); setNativeError(''); setViewMessage('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/views/' + encodeURIComponent(view.name), {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filters: filters, sort: sortField === '' ? null : { field: sortField, dir: sortDir }, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '保存视图失败'))
            setNativeTable(body.table)
            setViewMessage('视图已保存')
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '保存视图失败') })
          .then(function () { setNativeBusy(false) })
      }

      function addNativeFilter() {
        if (filterField === '') return
        const field = nativeFields.find(function (item) { return item.key === filterField })
        if (field === undefined) return
        setFilters(filters.concat([{ field: filterField, op: filterOp, value: filterValue, label: field.label }]))
        setFilterValue('')
      }


      function createNativeView() {
        if (nativeTable === null || nativeBusy) return
        if (String(viewName).trim() === '') { setNativeError('视图名必填'); return }
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/views', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: viewName, type: viewType, groupBy: viewGroupBy, dateField: viewDateField, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '新建视图失败'))
            setNativeTable(body.table)
            setViewDraftOpen(false)
            setViewName('')
            setNativeView(viewType)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '新建视图失败') })
          .then(function () { setNativeBusy(false) })
      }

      function deleteNativeView() {
        if (nativeTable === null || nativeBusy) return
        const view = (nativeTable.views || []).find(function (item) { return item.type === nativeView })
        if (view === undefined) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('删除视图「' + view.name + '」？')) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/views/' + encodeURIComponent(view.name), {
          method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '删除视图失败'))
            setNativeTable(body.table)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '删除视图失败') })
          .then(function () { setNativeBusy(false) })
      }

      function runAggregate() {
        if (nativeTable === null || nativeBusy) return
        setNativeBusy(true); setNativeError(''); setAggResult(null)
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/aggregate', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ groupBy: aggGroupBy, metrics: [{ field: aggOp === 'count' ? '*' : aggField, op: aggOp }] }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '聚合失败'))
            setAggResult(body.rows || [])
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '聚合失败') })
          .then(function () { setNativeBusy(false) })
      }


      function loadBackups() {
        fetch(BASE + '/office/native/backups', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok === true) setBackups(body.backups || []) })
          .catch(function () { /* 预览环境无接口 */ })
      }

      function createBackup() {
        fetch(BASE + '/office/native/backup', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '备份失败'))
            setMaintenanceMsg('已备份：' + String(body.backup.name))
            loadBackups()
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '备份失败') })
      }

      function restoreBackupNow() {
        if (backupName === '') { setNativeError('先选择备份'); return }
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('恢复会覆盖当前库（会先自动备份当前库），确认？')) return
        fetch(BASE + '/office/native/restore', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: backupName, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '恢复失败'))
            setMaintenanceMsg('已恢复 ' + String(body.restored) + ' 张表')
            setNativeTable(null)
            loadNative()
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '恢复失败') })
      }


      function bulkDeleteRecords() {
        if (nativeTable === null || nativeBusy || selectedIds.length === 0) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('删除选中的 ' + String(selectedIds.length) + ' 条记录？')) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/records', {
          method: 'DELETE', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ids: selectedIds, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '批量删除失败'))
            setNativeTable(body.table)
            setSelectedIds([])
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '批量删除失败') })
          .then(function () { setNativeBusy(false) })
      }


      function moveNativeField(key, dir) {
        if (nativeTable === null || nativeBusy) return
        setNativeBusy(true); setNativeError('')
        fetch(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/fields/' + encodeURIComponent(key) + '/move', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dir: dir, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '移动字段失败'))
            setNativeTable(body.table)
          })
          .catch(function (cause) { setNativeError(cause && cause.message ? cause.message : '移动字段失败') })
          .then(function () { setNativeBusy(false) })
      }

      function checkFormula() {
        setFormulaMsg('')
        fetch(BASE + '/office/native/validate-formula', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expression: fieldOptions }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '校验失败'))
            setFormulaMsg(body.valid ? '公式语法正确' : '公式错误：' + String(body.error))
          })
          .catch(function (cause) { setFormulaMsg(cause && cause.message ? cause.message : '校验失败') })
      }


      const engines = data && Array.isArray(data.engines) ? data.engines : []
      const templates = data && Array.isArray(data.templates) ? data.templates : []
      const counts = data && data.counts ? data.counts : { engines: 0, openSource: 0, withMcp: 0, templates: 0 }
      const needle = String(query || '').trim().toLowerCase()
      const visible = engines.filter(function (engine) {
        if (filter === 'open' && engine.license.openSource !== true) return false
        if (filter === 'mcp' && engine.mcp.status === 'none') return false
        if (filter === 'cn' && (engine.tags || []).indexOf('国内友好') === -1) return false
        if (needle === '') return true
        return [engine.name, engine.name_zh, engine.summary, engine.license.label].concat(engine.tags || []).join(' ').toLowerCase().indexOf(needle) >= 0
      })
      const CAP = { grid: '网格', kanban: '看板', calendar: '日历', form: '表单', formula: '公式', link: '关联', automation: '自动化', api: 'API' }
      const selectedTemplate = templates.find(function (item) { return item.id === templateId }) || null
      const nativeFields = nativeTable && Array.isArray(nativeTable.fields) ? nativeTable.fields : []
      const nativeSelectField = nativeFields.find(function (field) { return field.type === 'select' }) || null
      const nativeDateField = nativeFields.find(function (field) { return field.type === 'date' }) || null
      const nativeTitleField = nativeFields.find(function (field) { return field.type === 'text' }) || nativeFields[0] || null

      function nativeValue(record, key) {
        if (record.values && record.values[key] !== undefined) return record.values[key]
        if (record.computed && record.computed[key] !== undefined) return record.computed[key]
        return ''
      }

      function nativeMatch(record, filter) {
        const value = nativeValue(record, filter.field)
        const text = String(value === undefined || value === null ? '' : value)
        const needle = String(filter.value === undefined ? '' : filter.value)
        if (filter.op === 'empty') return text === ''
        if (filter.op === 'notempty') return text !== ''
        if (filter.op === 'contains') return text.toLowerCase().indexOf(needle.toLowerCase()) >= 0
        if (filter.op === 'eq') return text === needle
        if (filter.op === 'neq') return text !== needle
        const a = Number(value)
        const b = Number(needle)
        if (Number.isFinite(a) && Number.isFinite(b)) {
          if (filter.op === 'gt') return a > b
          if (filter.op === 'gte') return a >= b
          if (filter.op === 'lt') return a < b
          if (filter.op === 'lte') return a <= b
        }
        if (filter.op === 'gt') return text > needle
        if (filter.op === 'gte') return text >= needle
        if (filter.op === 'lt') return text < needle
        if (filter.op === 'lte') return text <= needle
        return true
      }

      const visibleNativeRecords = nativeTable === null ? [] : nativeTable.records.filter(function (record) {
        return filters.every(function (filter) { return nativeMatch(record, filter) })
      }).sort(function (a, b) {
        if (sortField === '') return 0
        const av = nativeValue(a, sortField)
        const bv = nativeValue(b, sortField)
        const an = Number(av)
        const bn = Number(bv)
        const result = Number.isFinite(an) && Number.isFinite(bn) ? an - bn : String(av).localeCompare(String(bv))
        return sortDir === 'desc' ? -result : result
      })
      const nativeRows = queryResult !== null && Array.isArray(queryResult.records) ? queryResult.records : visibleNativeRecords
      const nativeTotal = queryResult !== null ? Number(queryResult.total || 0) : visibleNativeRecords.length

      function nativeCell(record, field) {
        if (field.type === 'reverse') {
          const items = record.computed && Array.isArray(record.computed[field.key]) ? record.computed[field.key] : []
          return h('span', { key: 'r', style: { fontSize: 10, color: C.text2 } }, items.length === 0 ? '—' : items.map(function (item) { return item.title }).join(', '))
        }
        if (field.type === 'formula') {
          return h('span', { key: 'f', style: { fontSize: 10, color: C.text2, fontFamily: MONO } }, String(record.computed && record.computed[field.key] !== undefined ? record.computed[field.key] : ''))
        }
        const value = record.values ? record.values[field.key] : ''
        if (field.type === 'link' || field.type === 'multilink') {
          const target = linkData[field.link_table]
          const targetTitle = target && (target.fields || []).find(function (item) { return item.type === 'text' }) || null
          const options = ((target && target.records) || []).map(function (item) {
            return h('option', { key: item.id, value: item.id }, targetTitle === null ? item.id : String(item.values[targetTitle.key] || item.id))
          })
          if (field.type === 'multilink') {
            const current = Array.isArray(value) ? value.map(String) : []
            return h('select', {
              key: 'mlink', multiple: true, size: 2, value: current,
              'aria-label': '关联 ' + String(field.label),
              onChange: function (event) { saveNativeCell(record, field, Array.from(event.target.selectedOptions).map(function (option) { return option.value })) },
              style: { width: '100%', minHeight: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, options)
          }
          return h('select', {
            key: 'link', value: value === undefined ? '' : String(value),
            'aria-label': '关联 ' + String(field.label),
            onChange: function (event) { saveNativeCell(record, field, event.target.value) },
            style: { width: '100%', height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
          }, [h('option', { key: 'empty', value: '' }, '')].concat(options))
        }
        if (field.type === 'select') {
          return h('select', {
            key: 's', value: value === undefined ? '' : String(value),
            onChange: function (event) { saveNativeCell(record, field, event.target.value) },
            style: { width: '100%', height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
          }, [h('option', { key: 'empty', value: '' }, '')].concat((field.options || []).map(function (option) { return h('option', { key: option, value: option }, option) })))
        }
        const inputType = field.type === 'number' || field.type === 'percent' ? 'number' : (field.type === 'date' ? 'date' : 'text')
        const defaultValue = field.type === 'multiselect'
          ? (Array.isArray(value) ? value.join(', ') : String(value || ''))
          : String(value === undefined || value === null ? '' : value)
        return h('input', {
          key: 'i' + String(defaultValue), type: inputType, defaultValue: defaultValue,
          onBlur: function (event) {
            let next = event.target.value
            if (field.type === 'multiselect') next = next.split(',').map(function (item) { return item.trim() }).filter(Boolean)
            if (String(next) === String(value === undefined ? '' : value)) return
            saveNativeCell(record, field, next)
          },
          style: { width: '100%', height: 24, padding: '0 5px', fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text, outline: 'none' },
        })
      }


      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, [
        h(SectionTitle, {
          key: 'engines-t', title: '智能表引擎', count: counts.engines,
          extra: h('span', { key: 'c', style: { fontSize: 10.5, color: C.text2 } },
            '开源 ' + String(counts.openSource) + ' · 支持 MCP ' + String(counts.withMcp)),
        }),
        h('div', { key: 'filters', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } }, [
          [['', '全部'], ['open', '开源'], ['mcp', '支持 MCP'], ['cn', '国内友好']].map(function (pair) {
            return h(Button, {
              key: 'f-' + pair[0], size: 'xs', variant: filter === pair[0] ? 'primary' : 'secondary',
              onClick: function () { setFilter(pair[0]) },
            }, pair[1])
          }),
          h('input', {
            key: 'q', value: query, placeholder: '搜索引擎 / 许可证 / 标签', spellCheck: false,
            'aria-label': '搜索引擎、许可证或标签',
            onChange: function (event) { setQuery(event.target.value) },
            style: { flex: '1 1 180px', minWidth: 140, height: 24, padding: '0 8px', fontSize: 11, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.panel, color: C.text, outline: 'none' },
          }),
        ]),
        error === '' ? null : h('div', { key: 'err', style: { fontSize: 10.5, color: C.err } }, error),
        visible.length === 0
          ? h('div', { key: 'empty', style: { fontSize: 11, color: C.text2, padding: '12px 2px' } }, '没有匹配的智能表引擎')
          : null,
        h('div', { key: 'grid', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 8 } },
          visible.map(function (engine) {
            const caps = Object.keys(CAP).filter(function (key) { return engine.capabilities[key] === true })
            return h('div', { key: engine.id, style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 150 } }, [
              h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } }, [
                h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(engine.name_zh || engine.name)),
                h(Chip, { key: 'l', text: String(engine.license.label), color: engine.license.openSource === true ? C.ok : C.warn }),
              ]),
              h('div', { key: 's', title: String(engine.summary || ''), style: { fontSize: 10.5, color: C.text2, lineHeight: '16px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' } }, String(engine.summary || '')),
              h('div', { key: 'meta', style: { display: 'flex', gap: 8, fontSize: 9.5, color: C.text2, flexWrap: 'wrap' } }, [
                h('span', { key: 'repo', style: { fontFamily: MONO } }, String(engine.repo)),
                h('span', { key: 'stars' }, '★ ' + String(engine.stars)),
              ]),
              h('div', { key: 'caps', style: { display: 'flex', gap: 4, flexWrap: 'wrap' } }, [
                h(Chip, { key: 'mcp', text: String(engine.mcp.label), color: engine.mcp.status === 'official' ? C.ok : (engine.mcp.status === 'community' ? C.warn : C.idle) }),
                caps.map(function (key) { return h(Chip, { key: 'c-' + key, text: CAP[key], color: C.text2 }) }),
              ]),
              h('div', { key: 'ops', style: { display: 'flex', gap: 5, marginTop: 'auto', flexWrap: 'wrap' } }, [
                h(Button, { key: 'docs', size: 'xs', icon: 'open', onClick: function () { window.open('https://github.com/' + String(engine.repo), '_blank', 'noopener') } }, '仓库'),
                h(Button, {
                  key: 'copy', size: 'xs', icon: 'copy', title: '复制许可证与部署信息',
                  onClick: function () { copyText([engine.name, engine.license.label, engine.deploy, engine.license.note].join('\n')).then(function (done) { if (done) props.onCopied('部署信息已复制') }) },
                }, '复制信息'),
              ]),
            ])
          })),
        h(SectionTitle, { key: 'designer-t', title: '智能表逻辑设计器', count: counts.templates }),
        h('div', { key: 'designer', style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 } }, [
          h('div', { key: 'controls', style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } }, [
            h('span', { key: 'l1', style: { fontSize: 10.5, color: C.text2 } }, '目标引擎'),
            h('select', {
              key: 'engine', value: engineId, 'aria-label': '目标智能表引擎', onChange: function (event) { setEngineId(event.target.value) },
              style: { height: 26, fontSize: 11, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, padding: '0 6px' },
            }, [h('option', { key: 'g', value: '' }, '通用 schema')].concat(engines.map(function (engine) { return h('option', { key: engine.id, value: engine.id }, String(engine.name)) }))),
            h('span', { key: 'l2', style: { fontSize: 10.5, color: C.text2, marginLeft: 6 } }, '模板'),
            h('select', {
              key: 'template', value: templateId, 'aria-label': '智能表模板', onChange: function (event) { setTemplateId(event.target.value) },
              style: { height: 26, fontSize: 11, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, padding: '0 6px' },
            }, templates.map(function (item) { return h('option', { key: item.id, value: item.id }, String(item.name)) })),
            h('span', { key: 's', style: { flex: '1 1 auto' } }),
            h(Button, {
              key: 'copy', size: 'xs', icon: 'copy',
              onClick: function () { copyText(JSON.stringify(schema || {}, null, 2)).then(function (done) { if (done) props.onCopied('schema 已复制') }) },
            }, '复制 schema'),
          ]),
          selectedTemplate === null ? null : h('div', { key: 'summary', style: { fontSize: 10.5, color: C.text2 } }, String(selectedTemplate.summary)),
          h('pre', { key: 'json', style: { margin: 0, padding: 8, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 6, fontSize: 9.5, lineHeight: '14px', fontFamily: MONO, color: C.text2, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' } }, JSON.stringify(schema || { note: '选择模板后生成' }, null, 2)),
          h('div', { key: 'note', style: { fontSize: 9.5, color: C.text2 } }, '生成的是通用 schema，不直接写外部表；字段类型/公式语法需按目标引擎映射。'),
        ]),
        h(SectionTitle, { key: 'native-t', title: '原生智能表（自研）', count: nativeTables.length }),
        h('div', { key: 'native-controls', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } }, [
          h('span', { key: 'l', style: { fontSize: 10.5, color: C.text2 } }, '从模板新建'),
          h('select', {
            key: 'template', value: nativeTemplate, 'aria-label': '原生表模板', onChange: function (event) { setNativeTemplate(event.target.value) },
            style: { height: 26, fontSize: 11, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, color: C.text, padding: '0 6px' },
          }, templates.map(function (item) { return h('option', { key: item.id, value: item.id }, String(item.name)) })),
          h(Button, { key: 'create', size: 'xs', variant: 'primary', disabled: nativeBusy, onClick: createNative }, nativeBusy ? '处理中…' : '新建原生表'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', onClick: loadNative }, '刷新'),
        ]),
        nativeError === '' ? null : h('div', { key: 'native-err', style: { fontSize: 10.5, color: C.err } }, nativeError),
        h('div', { key: 'maintenance', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 10 } }, [
          h(Button, { key: 'backup', size: 'xs', onClick: createBackup }, '备份'),
          h(Button, { key: 'export', size: 'xs', onClick: function () { window.open(BASE + '/office/native/export', '_blank', 'noopener') } }, '导出 JSON'),
          h('select', {
            key: 'restore', value: backupName, 'aria-label': '选择备份', onChange: function (event) { setBackupName(event.target.value) },
            style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
          }, [h('option', { key: 'none', value: '' }, backups.length === 0 ? '暂无备份' : '选择备份')].concat(backups.map(function (item) { return h('option', { key: item.name, value: item.name }, item.name) }))),
          h(Button, { key: 'restore-go', size: 'xs', onClick: restoreBackupNow, disabled: backupName === '' }, '恢复'),
          maintenanceMsg === '' ? null : h('span', { key: 'm', style: { color: C.text2 } }, maintenanceMsg),
        ]),
        importMessage === '' ? null : h('div', { key: 'import-msg', style: { fontSize: 10, color: C.text2 } }, importMessage),
        nativeTables.length === 0
          ? h('div', { key: 'native-empty', style: { fontSize: 10.5, color: C.text2, padding: '8px 2px' } }, '还没有原生表。选模板新建一张，数据保存在本机（0600）。')
          : h('div', { key: 'native-list', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, nativeTables.map(function (table) {
              return h(Button, {
                key: table.id, size: 'xs', variant: nativeTable && nativeTable.id === table.id ? 'primary' : 'secondary',
                onClick: function () { openNative(table.id) },
              }, String(table.name) + ' · ' + String(table.record_count) + ' 行')
            })),
        nativeTable === null ? null : h('div', { key: 'native-detail', style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 } }, [
          h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, [
            h('span', { key: 'n', style: { fontSize: 12.5, fontWeight: 600 } }, String(nativeTable.name)),
            h(Chip, { key: 'c', text: String(nativeTotal) + '/' + String(nativeTable.records.length) + ' 行', color: C.text2 }),
            h('span', { key: 's', style: { flex: '1 1 auto' } }),
            [['grid', '网格'], ['kanban', '看板'], ['calendar', '日历']].map(function (pair) {
              return h(Button, {
                key: 'v-' + pair[0], size: 'xs', variant: nativeView === pair[0] ? 'primary' : 'secondary',
                onClick: function () { setNativeView(pair[0]) },
              }, pair[1])
            }),
            h(Button, { key: 'view-add', size: 'xs', onClick: function () { setViewDraftOpen(!viewDraftOpen) } }, viewDraftOpen ? '收起视图' : '视图'),
            h(Button, { key: 'view-del', size: 'xs', onClick: deleteNativeView, disabled: nativeBusy }, '删视图'),
            h(Button, { key: 'agg', size: 'xs', onClick: function () { setAggOpen(!aggOpen) } }, aggOpen ? '收起聚合' : '聚合'),
            h(Button, { key: 'add', size: 'xs', onClick: addNativeRow, disabled: nativeBusy }, '+ 一行'),
            selectedIds.length === 0 ? null : h(Button, { key: 'bulk', size: 'xs', onClick: bulkDeleteRecords, disabled: nativeBusy }, '删除选中 ' + String(selectedIds.length)),
            h(Button, { key: 'field', size: 'xs', onClick: function () { setFieldDraftOpen(!fieldDraftOpen) }, disabled: nativeBusy }, fieldDraftOpen ? '收起字段' : '+ 字段'),
            h(Button, {
              key: 'csv', size: 'xs', title: '导出 CSV',
              onClick: function () { window.open(BASE + '/office/native/tables/' + encodeURIComponent(nativeTable.id) + '/export.csv', '_blank', 'noopener') },
            }, 'CSV'),
            h(Button, {
              key: 'import', size: 'xs', disabled: importing,
              onClick: function () { if (nativeFileRef.current) nativeFileRef.current.click() },
            }, importing ? '导入中…' : '导入 CSV'),
            h('input', {
              key: 'file', ref: nativeFileRef, type: 'file', accept: '.csv,text/csv',
              style: { display: 'none' }, onChange: prepareImportFile,
            }),
            h(Button, { key: 'drop', size: 'xs', onClick: deleteNativeTable, disabled: nativeBusy }, dropConfirm ? '确认删表' : '删表'),
          ]),
          csvDraft === null ? null : h('div', { key: 'csv-map', style: { border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 } }, [
            h('div', { key: 't', style: { fontSize: 10.5, color: C.text2 } }, 'CSV 字段映射（表头 → 字段）'),
            h('div', { key: 'rows', style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflow: 'auto' } }, csvDraft.headers.map(function (header) {
              return h('div', { key: header, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 10.5 } }, [
                h('span', { key: 'h', style: { minWidth: 100, color: C.text2 } }, header),
                h('span', { key: 'a', style: { color: C.idle } }, '→'),
                h('select', {
                  key: 's', value: csvMapping[header] || '', 'aria-label': '映射 ' + header,
                  onChange: function (event) { setCsvMapping(Object.assign({}, csvMapping, { [header]: event.target.value })) },
                  style: { flex: '1 1 auto', height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.panel, color: C.text },
                }, [h('option', { key: 'ignore', value: '' }, '忽略')].concat(nativeFields.filter(function (field) { return field.type !== 'formula' }).map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))),
              ])
            })),
            h('div', { key: 'ops', style: { display: 'flex', gap: 6, justifyContent: 'flex-end' } }, [
              h(Button, { key: 'cancel', size: 'xs', onClick: function () { setCsvDraft(null); setCsvMapping({}) } }, '取消'),
              h(Button, { key: 'ok', size: 'xs', variant: 'primary', disabled: importing, onClick: confirmCsvImport }, importing ? '导入中…' : '确认导入'),
            ]),
          ]),
          viewDraftOpen ? h('div', { key: 'view-draft', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 10.5 } }, [
            h('input', {
              key: 'n', value: viewName, placeholder: '视图名', 'aria-label': '新视图名',
              onChange: function (event) { setViewName(event.target.value) },
              style: { width: 110, height: 24, padding: '0 6px', fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }),
            h('select', {
              key: 't', value: viewType, 'aria-label': '视图类型', onChange: function (event) { setViewType(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [['grid', '网格'], ['kanban', '看板'], ['calendar', '日历']].map(function (pair) { return h('option', { key: pair[0], value: pair[0] }, pair[1]) })),
            viewType === 'kanban' ? h('select', {
              key: 'g', value: viewGroupBy, 'aria-label': '看板分组字段', onChange: function (event) { setViewGroupBy(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '分组字段')].concat(nativeFields.filter(function (field) { return field.type === 'select' }).map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))) : null,
            viewType === 'calendar' ? h('select', {
              key: 'd', value: viewDateField, 'aria-label': '日历日期字段', onChange: function (event) { setViewDateField(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '日期字段')].concat(nativeFields.filter(function (field) { return field.type === 'date' }).map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))) : null,
            h(Button, { key: 'c', size: 'xs', variant: 'primary', onClick: createNativeView, disabled: nativeBusy }, '创建视图'),
          ]) : null,
          aggOpen ? h('div', { key: 'agg-panel', style: { border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 } }, [
            h('div', { key: 'c', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 10.5 } }, [
              h('span', { key: 'gl', style: { color: C.text2 } }, '分组'),
              h('select', {
                key: 'g', value: aggGroupBy, 'aria-label': '聚合分组字段', onChange: function (event) { setAggGroupBy(event.target.value) },
                style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.panel, color: C.text },
              }, [h('option', { key: 'none', value: '' }, '不分组')].concat(nativeFields.map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))),
              h('select', {
                key: 'o', value: aggOp, 'aria-label': '聚合操作', onChange: function (event) { setAggOp(event.target.value) },
                style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.panel, color: C.text },
              }, [['count', '计数'], ['sum', '求和'], ['avg', '平均'], ['min', '最小'], ['max', '最大']].map(function (pair) { return h('option', { key: pair[0], value: pair[0] }, pair[1]) })),
              aggOp !== 'count' ? h('select', {
                key: 'f', value: aggField, 'aria-label': '聚合字段', onChange: function (event) { setAggField(event.target.value) },
                style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.panel, color: C.text },
              }, [h('option', { key: 'none', value: '' }, '数值字段')].concat(nativeFields.filter(function (field) { return field.type === 'number' || field.type === 'percent' }).map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))) : null,
              h(Button, { key: 'run', size: 'xs', onClick: runAggregate, disabled: nativeBusy }, '计算'),
            ]),
            aggResult === null ? null : h('div', { key: 'res', style: { overflow: 'auto' } }, h('table', { style: { borderCollapse: 'collapse', fontSize: 10 } }, [
              h('thead', { key: 'h' }, h('tr', null, Object.keys(aggResult[0] || { group: '' }).map(function (key) { return h('th', { key: key, style: { textAlign: 'left', padding: '3px 6px', color: C.text2, borderBottom: '1px solid ' + S.hairline } }, key) }))),
              h('tbody', { key: 'b' }, aggResult.map(function (row, index) {
                return h('tr', { key: index }, Object.keys(row).map(function (key) { return h('td', { key: key, style: { padding: '3px 6px', borderBottom: '1px solid ' + S.hairline } }, String(row[key])) }))
              })),
            ])),
          ]) : null,
          h('div', { key: 'view-tools', style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', fontSize: 10 } }, [
            h('span', { key: 'fl', style: { color: C.text2 } }, '筛选'),
            h('select', {
              key: 'ff', value: filterField, 'aria-label': '筛选字段', onChange: function (event) { setFilterField(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '字段')].concat(nativeFields.map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))),
            h('select', {
              key: 'fo', value: filterOp, 'aria-label': '筛选操作', onChange: function (event) { setFilterOp(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [['eq', '等于'], ['neq', '不等于'], ['contains', '包含'], ['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['empty', '为空'], ['notempty', '非空']].map(function (pair) { return h('option', { key: pair[0], value: pair[0] }, pair[1]) })),
            h('input', {
              key: 'fv', value: filterValue, placeholder: '值', 'aria-label': '筛选值',
              onChange: function (event) { setFilterValue(event.target.value) },
              style: { width: 90, height: 24, padding: '0 5px', fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }),
            h(Button, { key: 'fa', size: 'xs', onClick: addNativeFilter }, '添加'),
            filters.map(function (filter, index) {
              const field = nativeFields.find(function (item) { return item.key === filter.field })
              return h('span', { key: 'chip-' + index, style: { display: 'inline-flex', alignItems: 'center', gap: 3, padding: '1px 5px', borderRadius: 999, background: S.row, border: '1px solid ' + S.hairline, fontSize: 9.5 } }, [
                String(field ? field.label : filter.field) + ' ' + String(filter.op) + ' ' + String(filter.value),
                h('button', { key: 'x', type: 'button', 'aria-label': '移除筛选', onClick: function () { setFilters(filters.filter(function (_item, i) { return i !== index })) }, style: { border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: C.idle } }, '×'),
              ])
            }),
            h('span', { key: 'sl', style: { color: C.text2, marginLeft: 4 } }, '排序'),
            h('select', {
              key: 'sf', value: sortField, 'aria-label': '排序字段', onChange: function (event) { setSortField(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '无')].concat(nativeFields.map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))),
            h('select', {
              key: 'sd', value: sortDir, 'aria-label': '排序方向', onChange: function (event) { setSortDir(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'asc', value: 'asc' }, '升序'), h('option', { key: 'desc', value: 'desc' }, '降序')]),
            h(Button, { key: 'save', size: 'xs', onClick: saveNativeView }, '保存视图'),
            viewMessage === '' ? null : h('span', { key: 'msg', style: { color: C.text2 } }, viewMessage),
          ]),
          fieldDraftOpen ? h('div', { key: 'field-draft', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } }, [
            h('input', {
              key: 'l', value: fieldLabel, placeholder: '字段名', 'aria-label': '新字段名',
              onChange: function (event) { setFieldLabel(event.target.value) },
              style: { height: 24, padding: '0 6px', fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }),
            h('select', {
              key: 't', value: fieldType, 'aria-label': '字段类型', onChange: function (event) { setFieldType(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, ['text', 'longtext', 'select', 'multiselect', 'number', 'percent', 'date', 'user', 'link', 'multilink', 'reverse', 'formula'].map(function (type) { return h('option', { key: type, value: type }, type) })),
            (fieldType === 'select' || fieldType === 'multiselect' || fieldType === 'formula') ? h('input', {
              key: 'o', value: fieldOptions, 'aria-label': fieldType === 'formula' ? '公式表达式' : '字段选项',
              placeholder: fieldType === 'formula' ? '公式，例如 IF(progress >= 100, "完成", "进行中")' : '选项，逗号分隔',
              onChange: function (event) { setFieldOptions(event.target.value) },
              style: { flex: '1 1 220px', height: 24, padding: '0 6px', fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }) : null,
            (fieldType === 'link' || fieldType === 'multilink') ? h('select', {
              key: 'lt', value: fieldLinkTable, 'aria-label': '关联目标表', onChange: function (event) { setFieldLinkTable(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '目标表')].concat(nativeTables.filter(function (item) { return nativeTable === null || item.id !== nativeTable.id }).map(function (item) { return h('option', { key: item.id, value: item.id }, String(item.name)) }))) : null,
            fieldType === 'reverse' ? h('select', {
              key: 'rt', value: fieldLinkTable, 'aria-label': '反向来源表', onChange: function (event) { setFieldLinkTable(event.target.value); setFieldLinkField(''); loadLinkTable(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '来源表')].concat(nativeTables.filter(function (item) { return nativeTable === null || item.id !== nativeTable.id }).map(function (item) { return h('option', { key: item.id, value: item.id }, String(item.name)) }))) : null,
            fieldType === 'reverse' ? h('select', {
              key: 'rf', value: fieldLinkField, 'aria-label': '反向来源字段', onChange: function (event) { setFieldLinkField(event.target.value) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [h('option', { key: 'none', value: '' }, '来源 link 字段')].concat(((linkData[fieldLinkTable] && linkData[fieldLinkTable].fields) || []).filter(function (field) { return field.type === 'link' || field.type === 'multilink' }).map(function (field) { return h('option', { key: field.key, value: field.key }, String(field.label)) }))) : null,
            h(Button, { key: 'save', size: 'xs', variant: 'primary', onClick: addNativeField, disabled: nativeBusy }, '添加字段'),
            fieldType === 'formula' ? h(Button, { key: 'check', size: 'xs', onClick: checkFormula }, '校验公式') : null,
            formulaMsg === '' ? null : h('span', { key: 'fm', style: { color: formulaMsg.indexOf('正确') >= 0 ? C.text2 : C.err, fontSize: 10 } }, formulaMsg),
          ]) : null,
          nativeView === 'grid' ? h('div', { key: 'grid', style: { overflow: 'auto', border: '1px solid ' + S.hairline, borderRadius: 6 } }, h('table', { style: { borderCollapse: 'collapse', width: '100%', minWidth: 600 } }, [
            h('thead', { key: 'h' }, h('tr', null, [h('th', { key: 'sel', style: { width: 24, borderBottom: '1px solid ' + S.hairline } }, h('input', {
              type: 'checkbox', 'aria-label': '全选当前页', checked: nativeRows.length > 0 && nativeRows.every(function (record) { return selectedIds.indexOf(record.id) >= 0 }),
              onChange: function (event) {
                if (event.target.checked) setSelectedIds(Array.from(new Set(selectedIds.concat(nativeRows.map(function (record) { return record.id })))))
                else setSelectedIds(selectedIds.filter(function (id) { return !nativeRows.some(function (record) { return record.id === id }) }))
              },
            }))].concat(nativeFields.map(function (field) {
              return h('th', { key: field.key, style: { textAlign: 'left', padding: '5px 6px', fontSize: 10, color: C.text2, borderBottom: '1px solid ' + S.hairline, whiteSpace: 'nowrap' } }, [
                h('span', { key: 'l' }, String(field.label)),
                h('button', { key: 'up', type: 'button', title: '上移字段', 'aria-label': '上移字段 ' + String(field.label), onClick: function () { moveNativeField(field.key, 'up') }, style: { marginLeft: 3, border: 'none', background: 'transparent', color: C.idle, cursor: 'pointer', fontSize: 10, padding: 0 } }, '↑'),
                h('button', { key: 'dn', type: 'button', title: '下移字段', 'aria-label': '下移字段 ' + String(field.label), onClick: function () { moveNativeField(field.key, 'down') }, style: { border: 'none', background: 'transparent', color: C.idle, cursor: 'pointer', fontSize: 10, padding: 0 } }, '↓'),
                h('button', {
                  key: 'x', type: 'button', title: '删除字段', 'aria-label': '删除字段 ' + String(field.label),
                  onClick: function () { deleteNativeField(field.key) },
                  style: { marginLeft: 4, border: 'none', background: 'transparent', color: C.idle, cursor: 'pointer', fontSize: 11, padding: 0 },
                }, '×'),
              ])
            }).concat([h('th', { key: 'op', style: { width: 48, borderBottom: '1px solid ' + S.hairline } })])))),
            h('tbody', { key: 'b' }, nativeRows.length === 0
              ? h('tr', { key: 'empty' }, h('td', { colSpan: nativeFields.length + 2, style: { padding: 10, fontSize: 10.5, color: C.text2 } }, nativeTable.records.length === 0 ? '还没有记录，点「+ 一行」。' : '没有符合筛选条件的记录。'))
              : nativeRows.map(function (record) {
                  return h('tr', { key: record.id }, [h('td', { key: 'sel', style: { padding: '3px 5px', borderBottom: '1px solid ' + S.hairline } }, h('input', {
                    type: 'checkbox', 'aria-label': '选择记录', checked: selectedIds.indexOf(record.id) >= 0,
                    onChange: function (event) {
                      if (event.target.checked) setSelectedIds(selectedIds.concat([record.id]))
                      else setSelectedIds(selectedIds.filter(function (id) { return id !== record.id }))
                    },
                  }))].concat(nativeFields.map(function (field) {
                    return h('td', { key: field.key, style: { padding: '3px 5px', borderBottom: '1px solid ' + S.hairline, minWidth: 90 } }, nativeCell(record, field))
                  }).concat([
                    h('td', { key: 'op', style: { padding: '3px 5px', borderBottom: '1px solid ' + S.hairline } },
                      h(Button, { key: 'del', size: 'xs', onClick: function () { deleteNativeRow(record.id) }, disabled: nativeBusy }, '删')),
                  ])))
                })),
          ])) : null,
          nativeView === 'grid' && queryResult !== null ? h('div', { key: 'pager', style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 10.5, color: C.text2 } }, [
            h(Button, { key: 'prev', size: 'xs', disabled: Number(queryResult.page) <= 1, onClick: function () { loadNativeQuery(Math.max(1, Number(queryResult.page) - 1)) } }, '上一页'),
            h('span', { key: 'p' }, '第 ' + String(queryResult.page) + ' / ' + String(queryResult.pages) + ' 页 · 共 ' + String(queryResult.total) + ' 行'),
            h(Button, { key: 'next', size: 'xs', disabled: Number(queryResult.page) >= Number(queryResult.pages), onClick: function () { loadNativeQuery(Math.min(Number(queryResult.pages), Number(queryResult.page) + 1)) } }, '下一页'),
            h('span', { key: 's', style: { flex: '1 1 auto' } }),
            h('span', { key: 'pl' }, '每页'),
            h('select', {
              key: 'ps', value: String(querySize), 'aria-label': '每页行数', onChange: function (event) { setQuerySize(Number(event.target.value)) },
              style: { height: 24, fontSize: 10.5, border: '1px solid ' + S.hairline, borderRadius: 4, background: S.row, color: C.text },
            }, [20, 50, 100].map(function (size) { return h('option', { key: size, value: String(size) }, String(size)) })),
          ]) : null,
          nativeView === 'kanban' ? h('div', { key: 'kanban', style: { display: 'flex', gap: 8, overflow: 'auto' } },
            (nativeSelectField === null ? ['未分组'] : (nativeSelectField.options || []).concat(['未分组'])).map(function (group) {
              const rows = visibleNativeRecords.filter(function (record) {
                const value = nativeSelectField === null ? '' : String(record.values[nativeSelectField.key] || '')
                return group === '未分组' ? value === '' : value === group
              })
              return h('div', { key: group, style: { minWidth: 170, flex: '0 0 auto', border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, padding: 6 } }, [
                h('div', { key: 't', style: { fontSize: 10.5, fontWeight: 600, marginBottom: 4 } }, group + ' · ' + String(rows.length)),
                rows.map(function (record) {
                  return h('div', { key: record.id, style: { border: '1px solid ' + S.hairline, borderRadius: 5, background: S.panel, padding: '4px 6px', marginBottom: 4, fontSize: 10.5 } }, [
                    h('div', { key: 'n' }, nativeTitleField === null ? record.id : String(record.values[nativeTitleField.key] || record.id)),
                    h('div', { key: 'p', style: { fontSize: 9.5, color: C.text2 } }, nativeTitleField === null ? '' : String(record.values[nativeTitleField.key] || '')),
                  ])
                }),
              ])
            })) : null,
          nativeView === 'calendar' ? h('div', { key: 'cal', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            visibleNativeRecords.slice().sort(function (a, b) {
              return String(nativeDateField === null ? '' : a.values[nativeDateField.key] || '').localeCompare(String(nativeDateField === null ? '' : b.values[nativeDateField.key] || ''))
            }).map(function (record) {
              return h('div', { key: record.id, style: { display: 'flex', gap: 8, fontSize: 10.5, borderBottom: '1px solid ' + S.hairline, padding: '4px 2px' } }, [
                h('span', { key: 'd', style: { width: 88, color: C.text2, fontFamily: MONO } }, nativeDateField === null ? '—' : String(record.values[nativeDateField.key] || '未排期')),
                h('span', { key: 'n', style: { flex: '1 1 auto' } }, nativeTitleField === null ? record.id : String(record.values[nativeTitleField.key] || record.id)),
              ])
            })) : null,
        ]),
      ])
    }

    function OpsPanel(props) {
      const [versions, setVersions] = useState(props.versions || null)
      const [logs, setLogs] = useState(props.logs || null)
      const [loading, setLoading] = useState(false)
      const [query, setQuery] = useState('')
      const [status, setStatus] = useState('')
      const [source, setSource] = useState('')
      const [clearing, setClearing] = useState(false)
      const [error, setError] = useState('')

      function fetchLogs(nextQuery, nextStatus, nextSource) {
        const params = new URLSearchParams({ limit: '200' })
        if (nextQuery) params.set('query', nextQuery)
        if (nextStatus) params.set('status', nextStatus)
        if (nextSource) params.set('source', nextSource)
        return fetch(BASE + '/ops/logs?' + params.toString(), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { setLogs(body || null); if (body && body.ok === false) setError(String(body.error || '日志读取失败')) })
      }

      function load() {
        setLoading(true)
        setError('')
        Promise.all([
          fetch(BASE + '/ops/versions', { cache: 'no-store' }).then(function (r) { return r.json() }),
          fetchLogs(query, status, source),
        ])
          .then(function (pair) { setVersions(pair[0] || null) })
          .catch(function () { setError('版本或日志读取失败') })
          .then(function () { setLoading(false) })
      }

      useEffect(function () {
        if (props.versions !== null && props.logs !== null) return
        load()
      }, [])

      function applyStatus(next) {
        setStatus(next)
        fetchLogs(query, next, source)
      }

      function applySource(next) {
        setSource(next)
        fetchLogs(query, status, next)
      }

      function clearLogs() {
        if (clearing !== true) {
          setClearing(true)
          return
        }
        fetch(BASE + '/ops/logs/clear', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            setClearing(false)
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '清理失败'))
            if (typeof props.onCopied === 'function') props.onCopied('已轮转审计日志')
            load()
          })
          .catch(function (cause) { setClearing(false); setError(cause && cause.message ? cause.message : '清理失败') })
      }

      const v = versions || {}
      const runtime = v.runtime || {}
      const deps = v.deps || {}
      const counts = deps.counts || {}
      const logData = logs || {}
      const stats = logData.stats || { total: 0, success: 0, failed: 0, other: 0 }
      const entries = Array.isArray(logData.entries) ? logData.entries : []

      function versionCard(key, label, value, note, color) {
        return h('div', { key: key, style: { border: '1px solid ' + S.hairline, borderRadius: 8, background: S.panel, padding: '8px 10px', minWidth: 150 } }, [
          h('div', { key: 'l', style: { fontSize: 10, color: C.text2 } }, label),
          h('div', { key: 'v', style: { fontSize: 15, fontWeight: 600, fontFamily: MONO, color: color || C.text, marginTop: 2 } }, String(value || '—')),
          note ? h('div', { key: 'n', style: { fontSize: 9.5, color: C.text2, marginTop: 2 } }, note) : null,
        ])
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, [
        h(SectionTitle, { key: 'vt', title: '版本管理', count: 5 }),
        error === '' ? null : h('div', { key: 'err', style: { color: C.err, fontSize: 11 } }, error),
        h('div', { key: 'vg', style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, [
          versionCard('hub', 'Hub 插件', v.hub && v.hub.version, v.hub && v.hub.plugin),
          versionCard('dsh', 'DSH 宿主', runtime.dsh, runtime.electron ? 'Electron ' + runtime.electron : ''),
          versionCard('node', 'Node', runtime.node, runtime.platform + ' / ' + runtime.arch),
          versionCard('pkg', 'pnpm / Python', [v.managers && v.managers.pnpm, v.managers && v.managers.python].filter(Boolean).join(' · '), '包管理器'),
          versionCard('deps', '依赖', (counts.ok || 0) + ' 可用 / ' + (counts.outdated || 0) + ' 偏低', (counts.absent || 0) + ' 缺失 · ' + (counts.managed || 0) + ' 受管', (counts.outdated || 0) > 0 ? C.warn : C.ok),
        ]),
        h('div', { key: 'vops', style: { display: 'flex', gap: 6, alignItems: 'center' } }, [
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', disabled: loading, onClick: load }, loading ? '刷新中' : '刷新版本'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h('span', { key: 'p', style: { fontSize: 9.5, color: C.text2, fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 } }, logData.path || ''),
        ]),
        h(SectionTitle, { key: 'lt', title: '运行日志', count: stats.total }),
        h('div', { key: 'lf', style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } }, [
          [['', '全部来源'], ['audit', '审计'], ['event', '操作'], ['channel', '通道']].map(function (pair) {
            return h(Button, {
              key: 'src-' + pair[0], size: 'xs', variant: source === pair[0] ? 'primary' : 'secondary',
              onClick: function () { applySource(pair[0]) },
            }, pair[1])
          }),
          [['', '全部'], ['success', '成功'], ['failed', '失败'], ['received', '已接收']].map(function (pair) {
            return h(Button, {
              key: 'st-' + pair[0], size: 'xs', variant: status === pair[0] ? 'primary' : 'secondary',
              onClick: function () { applyStatus(pair[0]) },
            }, pair[1])
          }),
          h('input', {
            key: 'q', value: query, placeholder: '搜索内容 / 动作 / 通道', spellCheck: false,
            onChange: function (event) { setQuery(event.target.value) },
            onKeyDown: function (event) { if (event.key === 'Enter') fetchLogs(query, status, source) },
            style: { flex: '1 1 180px', minWidth: 140, height: 24, padding: '0 8px', fontSize: 11, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.panel, color: C.text, outline: 'none' },
          }),
          h(Button, { key: 'sr', size: 'xs', onClick: function () { fetchLogs(query, status, source) } }, '搜索'),
          h(Button, {
            key: 'cp', size: 'xs', icon: 'copy',
            onClick: function () { copyText(JSON.stringify(logData, null, 2)).then(function (done) { if (done && props.onCopied) props.onCopied('日志 JSON 已复制') }) },
          }, '复制'),
          h(Button, { key: 'cl', size: 'xs', variant: clearing ? 'primary' : 'secondary', onClick: clearLogs, title: '轮转审计日志为 .bak，不删除' }, clearing ? '确认清理审计' : '清理审计'),
        ]),
        h('div', { key: 'stats', style: { display: 'flex', gap: 12, fontSize: 10, color: C.text2 } }, [
          h('span', { key: 's0' }, '审计 ' + String((stats.sources && stats.sources.audit) || 0) + ' · 操作 ' + String((stats.sources && stats.sources.event) || 0) + ' · 通道 ' + String((stats.sources && stats.sources.channel) || 0)),
          h('span', { key: 's1', style: { color: C.ok } }, '成功 ' + String(stats.success)),
          h('span', { key: 's2', style: { color: C.err } }, '失败 ' + String(stats.failed)),
          h('span', { key: 's3' }, '其他 ' + String(stats.other)),
          h('span', { key: 's4' }, '显示 ' + String(entries.length) + ' / 扫描 ' + String(logData.scanned || stats.total || 0)),
        ]),
        entries.length === 0
          ? h('div', { key: 'empty', style: { fontSize: 11, color: C.text2, padding: '14px 0' } }, '没有匹配的审计记录（动作执行后才会写入）')
          : h('div', { key: 'list', style: { display: 'flex', flexDirection: 'column', borderTop: '1px solid ' + S.hairline } }, entries.map(function (entry, index) {
              const ok = entry.status === 'success'
              const time = String(entry.at || '').replace('T', ' ').slice(5, 19)
              const sourceText = entry.source === 'audit' ? '审计' : (entry.source === 'event' ? '操作' : '通道')
              return h('div', {
                key: 'log-' + index,
                style: { display: 'grid', gridTemplateColumns: '92px 1fr 70px 64px 56px', gap: 6, alignItems: 'center', padding: '5px 2px', borderBottom: '1px solid ' + S.hairline, fontSize: 10.5 },
              }, [
                h('span', { key: 't', style: { color: C.text2, fontFamily: MONO } }, time),
                h('span', { key: 'a', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: MONO } }, String(entry.title || '') + (entry.message ? ' · ' + String(entry.message) : '')),
                h('span', { key: 'src', style: { color: C.text2 } }, sourceText),
                h('span', { key: 'st', style: { color: ok ? C.ok : (entry.status === 'failed' ? C.err : C.warn) } }, ok ? '成功' : (entry.status === 'failed' ? '失败' : (entry.status === 'received' ? '已接收' : (entry.status || '其他')))),
                h('span', { key: 'd', style: { color: C.text2, textAlign: 'right' } }, String(entry.elapsed_ms || 0) + 'ms'),
              ])
            })),
      ])
    }

    function DepsPanel(props) {
      const seed = props.data || null
      const [data, setData] = useState(seed)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [actions, setActions] = useState([])
      const refreshed = useRef({})
      const [verifyResults, setVerifyResults] = useState(props.initialVerify || {})
      const [verifying, setVerifying] = useState('')

      function applyVerify(results) {
        const next = Object.assign({}, verifyResults)
        for (const result of results || []) next[result.id] = result
        setVerifyResults(next)
      }

      function verifyDep(item) {
        if (verifying !== '') return
        setVerifying(item.id)
        fetch(BASE + '/deps/verify', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: item.id, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { applyVerify(body && body.results); if (body && body.ok === false) setError('验证未通过：' + String(item.name_zh || item.id)) })
          .catch(function () { setError('验证请求失败') })
          .then(function () { setVerifying('') })
      }

      function verifyAll() {
        if (verifying !== '') return
        setVerifying('all')
        fetch(BASE + '/deps/verify', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) { applyVerify(body && body.results); if (body && body.ok === false) setError('部分依赖验证未通过') })
          .catch(function () { setError('验证请求失败') })
          .then(function () { setVerifying('') })
      }

      const loadActions = useCallback(function () {
        return fetch(BASE + '/actions', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) return
            const list = Array.isArray(body.actions) ? body.actions : []
            setActions(list)
            for (const action of list) {
              if (action.status === 'ok' && refreshed.current[action.id] !== true) {
                refreshed.current[action.id] = true
                load(true)
              }
            }
          })
          .catch(function () { /* 保留旧状态 */ })
      }, [])

      useEffect(function () {
        loadActions()
        const timer = setInterval(loadActions, 2000)
        return function () { clearInterval(timer) }
      }, [loadActions])

      function runDep(item, kind) {
        fetch(BASE + '/deps/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: item.id, kind: kind, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '启动失败'))
            if (props.onCopied) props.onCopied(String(body.note || '已开始'))
            loadActions()
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '启动失败') })
      }

      const load = useCallback(function (force) {
        setLoading(true); setError('')
        return fetch(BASE + '/deps' + (force === true ? '?refresh=1' : ''), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) setData(body); else setError(String((body && body.error) || '加载失败')) })
          .catch(function () { setError('依赖盘点失败') })
          .then(function () { setLoading(false) })
      }, [])

      useEffect(function () { if (seed === null) load(false) }, [seed, load])

      const items = data && Array.isArray(data.items) ? data.items : []
      const counts = data && data.counts ? data.counts : {}
      const groups = [
        { id: 'runtime', label: '运行时' },
        { id: 'package', label: '包管理' },
        { id: 'vcs', label: '版本控制' },
        { id: 'container', label: '容器' },
        { id: 'tool', label: '命令行工具' },
      ]
      const statusMap = {
        ok: { text: '可用', color: C.ok },
        outdated: { text: '版本偏低', color: C.warn },
        absent: { text: '缺失', color: C.idle },
        managed: { text: '受管（只读）', color: C.brand },
        unknown: { text: '版本未知', color: C.warn },
      }
      const verifyList = Object.keys(verifyResults || {}).map(function (key) { return verifyResults[key] })
      const verifyPassed = verifyList.filter(function (item) { return item && item.ok === true }).length
      return h('div', { style: { display: 'flex', flexDirection: 'column' } }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '2px 0 7px' } }, [
          h('span', { key: 't', style: { fontSize: 13, fontWeight: 600 } }, '环境依赖库'),
          h(Chip, { key: 'ok', text: '可用 ' + String(counts.ok || 0), color: C.ok }),
          h(Chip, { key: 'miss', text: '缺失 ' + String(counts.absent || 0), color: C.idle }),
          h(Chip, { key: 'old', text: '版本偏低 ' + String(counts.outdated || 0), color: C.warn }),
          h(Chip, { key: 'managed', text: '受管 ' + String(counts.managed || 0), color: C.brand }),
          verifyList.length === 0 ? null : h(Chip, {
            key: 'verified', text: '验证通过 ' + String(verifyPassed) + '/' + String(verifyList.length),
            color: verifyPassed === verifyList.length ? C.ok : C.warn,
          }),
          h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'v', size: 'xs', disabled: verifying !== '', onClick: verifyAll }, verifying === 'all' ? '验证中…' : '验证全部'),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', disabled: loading, onClick: function () { load(true) } }, loading ? '探测中' : '重新探测'),
        ]),
        h('div', { key: 'note', style: { fontSize: 10.5, color: C.text2, padding: '0 2px 8px' } },
          String((data && data.note) || '只读盘点 + 白名单安装/升级；受管运行时只读。')),
        error === '' ? null : h('div', { key: 'err', role: 'status', style: { fontSize: 11, color: C.err, padding: '0 2px 6px' } }, error),
        items.length === 0 ? h(EmptyState, { key: 'empty', text: loading ? '正在探测本机依赖…' : '没有可展示的依赖', actionLabel: '重新探测', onAction: function () { load(true) } }) : null,
        groups.map(function (group) {
          const list = items.filter(function (item) { return item.category === group.id })
          if (list.length === 0) return null
          return h('div', { key: group.id, style: { display: 'flex', flexDirection: 'column' } }, [
            h('div', { key: 'lbl', style: { fontSize: 10.5, color: C.text2, margin: '8px 0 5px', letterSpacing: '0.03em' } }, group.label + ' · ' + String(list.length)),
            h('div', { key: 'g', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8, marginBottom: 4 } },
              list.map(function (item) {
                const state = statusMap[item.status] || { text: item.status, color: C.text2 }
                const action = actions.filter(function (entry) { return entry.vendor === 'dep-' + item.id }).slice(-1)[0]
                const running = action !== undefined && action.status === 'running'
                const verify = verifyResults[item.id]
                return h('div', { key: item.id, style: { border: '1px solid ' + S.hairline, borderRadius: 10, background: S.panel, padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 96 } }, [
                  h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } }, [
                    h('code', { key: 'b', style: { fontFamily: MONO, fontSize: 12, fontWeight: 600, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(item.bin || item.id)),
                    h('span', { key: 'z', style: { fontSize: 10, color: C.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(item.name_zh || '')),
                    h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
                    h(Chip, { key: 's', text: state.text, color: state.color }),
                  ]),
                  h('div', { key: 'meta', style: { display: 'flex', gap: 8, fontSize: 10.5, color: C.text2, flexWrap: 'wrap' } }, [
                    h('span', { key: 'v' }, item.version === '' ? '未安装' : 'v' + String(item.version)),
                    h('span', { key: 'r' }, '要求 ≥ ' + String(item.required)),
                    item.managed ? h('span', { key: 'm', style: { color: C.brand } }, 'DSH 受管') : null,
                  ]),
                  item.path === '' ? null : h('div', { key: 'p', title: String(item.path), style: { fontSize: 9.5, color: C.text2, fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(item.path)),
                  h('div', { key: 'ops', style: { display: 'flex', gap: 5, alignItems: 'center', marginTop: 'auto', flexWrap: 'wrap', minWidth: 0 } }, [
                    item.managed === true ? null : (item.status === 'absent' || item.status === 'outdated' ? h(Button, {
                      key: 'run', size: 'xs', variant: 'primary', disabled: running,
                      onClick: function () { runDep(item, item.status === 'outdated' ? 'upgrade' : 'install') },
                    }, running ? (item.status === 'outdated' ? '升级中…' : '安装中…') : (item.status === 'outdated' ? '升级' : '安装')) : null),
                    item.install === '' || item.install === undefined || item.managed || item.status === 'ok' ? null : h(Button, {
                      key: 'i', size: 'xs', icon: 'copy', title: '复制安装命令（不会自动执行）',
                      onClick: function () { copyText(String(item.install)).then(function (done) { if (done && props.onCopied) props.onCopied('安装命令已复制') }) },
                    }, item.status === 'outdated' ? '复制升级命令' : '复制安装命令'),
                    item.docs === undefined ? null : h(Button, {
                      key: 'd', size: 'xs', icon: 'open', title: '打开官方文档',
                      onClick: function () { window.open(String(item.docs), '_blank', 'noopener') },
                    }, '文档'),
                    item.status === 'absent' ? null : h(Button, {
                      key: 'verify', size: 'xs', disabled: verifying !== '',
                      onClick: function () { verifyDep(item) },
                    }, verifying === item.id ? '验证中…' : '验证'),
                    h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
                    item.error === '' || item.status === 'absent' ? null : h('span', { key: 'e', title: String(item.error), style: { fontSize: 9.5, color: C.err } }, '探测失败'),
                  ]),
                  action === undefined ? null : h(ActionProgress, { key: 'prog', action: action }),
                  verify === undefined ? null : h('div', {
                    key: 'verify', title: String(verify.output || verify.error || ''),
                    style: { fontSize: 9.5, color: verify.ok === true ? C.ok : C.err, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                  }, verify.ok === true
                    ? '验证通过 · ' + String(verify.latency_ms || 0) + 'ms' + (verify.output === '' ? '' : ' · ' + String(verify.output))
                    : '验证失败：' + String(verify.error || '未知原因')),
                ])
              })),
          ])
        }),
      ])
    }

    /** 产品目录：厂商树（CLI + 控制台 + 只读资源查询）。 */
    function ProductsPanel(props) {
      const seed = props.data || null
      const [data, setData] = useState(seed)
      const [error, setError] = useState('')
      const [open, setOpen] = useState({})
      const [results, setResults] = useState(props.initialResults || {})
      const [busy, setBusy] = useState('')
      const [search, setSearch] = useState('')
      const [onlyReady, setOnlyReady] = useState(false)
      const [editing, setEditing] = useState('')
      const [draft, setDraft] = useState({})
      const [notice, setNotice] = useState('')
      const [actions, setActions] = useState([])
      const refreshed = useRef({})

      const loadActions = useCallback(function () {
        return fetch(BASE + '/actions', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) return
            const list = Array.isArray(body.actions) ? body.actions : []
            setActions(list)
            for (const action of list) {
              if (action.status === 'ok' && refreshed.current[action.id] !== true) {
                refreshed.current[action.id] = true
                reload(true)
              }
            }
          })
          .catch(function () { /* 保留旧状态 */ })
      }, [])

      useEffect(function () {
        loadActions()
        const timer = setInterval(loadActions, 2000)
        return function () { clearInterval(timer) }
      }, [loadActions])

      const reload = useCallback(function (force) {
        return fetch(BASE + '/products' + (force === true ? '?refresh=1' : ''), { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (body) { if (body && body.ok !== false) { setData(body); setError('') } else setError(String((body && body.error) || '加载失败')) })
          .catch(function () { setError('产品目录加载失败') })
      }, [])

      useEffect(function () {
        if (seed === null) reload()
      }, [seed, reload])

      function runProductAction(product, kind) {
        const vendor = product.cli && product.cli.action_vendor ? String(product.cli.action_vendor) : String(product.cliBin)
        fetch(BASE + '/actions/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ vendor: vendor, kind: kind, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '启动失败'))
            setNotice(String(body.note || '已开始'))
            setTimeout(function () { reload(true) }, kind === 'install' ? 5000 : 2500)
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '动作失败') })
      }

      function saveKeys(product) {
        const values = {}
        for (const key of (product.cli && product.cli.envKeys) || []) {
          const value = String(draft[product.id + '|' + key] || '').trim()
          if (value !== '') values[key] = value
        }
        if (Object.keys(values).length === 0) { setError('至少填写一项密钥'); return }
        fetch(BASE + '/credentials/profile', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'save', profile: product.profile.id, values: values }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '保存失败'))
            setEditing(''); setDraft({}); setNotice('密钥已保存到 ' + String(product.profile.id))
            reload()
          })
          .catch(function (cause) { setError(cause && cause.message ? cause.message : '保存失败') })
      }

      function toggle(id) {
        setOpen(Object.assign({}, open, { [id]: !(open[id] !== false) }))
      }

      function runQuery(product) {
        if (busy !== '') return
        setBusy(product.id); setError('')
        fetch(BASE + '/products/resources', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ productId: product.id, confirm: true }),
        })
          .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body } }) })
          .then(function (result) {
            setResults(Object.assign({}, results, { [product.id]: result.body }))
            if (!result.ok) setError(String((result.body && (result.body.error || result.body.stderr)) || '查询失败'))
          })
          .catch(function () { setError('查询请求失败') })
          .then(function () { setBusy('') })
      }

      const vendors = data && Array.isArray(data.vendors) ? data.vendors : []
      const total = data && typeof data.count === 'number' ? data.count : vendors.reduce(function (sum, vendor) { return sum + vendor.products.length }, 0)
      const keyword = search.trim().toLowerCase()
      const vendorsView = vendors.map(function (vendor) {
        return Object.assign({}, vendor, {
          products: vendor.products.filter(function (product) {
            const hit = keyword === '' || (String(product.name) + ' ' + String(product.name_zh) + ' ' + String(product.cliBin) + ' ' + String(product.id)).toLowerCase().indexOf(keyword) !== -1
            return hit && (onlyReady ? product.state === 'ready' : true)
          }),
        })
      }).filter(function (vendor) { return vendor.products.length > 0 })
      const shown = vendorsView.reduce(function (sum, vendor) { return sum + vendor.products.length }, 0)
      return h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0 } }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 2px 7px' } }, [
          h('span', { key: 't', style: { fontSize: 12.5, fontWeight: 600 } }, '产品目录'),
          h(Chip, { key: 'c', text: String(total) + ' 个产品', color: C.text2 }),
          h(Button, {
            key: 'ready', size: 'xs', variant: onlyReady ? 'primary' : 'secondary',
            onClick: function () { setOnlyReady(!onlyReady) },
          }, '只看已就绪'),
          h('span', { key: 's', style: { flex: '1 1 auto' } }),
          h('div', { key: 'search', style: { width: 200 } }, h(SearchBox, {
            value: search, placeholder: '搜索产品 / CLI', onChange: function (value) { setSearch(value) },
          })),
          h('span', { key: 'hint', style: { fontSize: 10.5, color: C.text2 } }, '显示 ' + String(shown) + ' 项'),
        ]),
        error === '' ? null : h('div', { key: 'err', role: 'status', style: { fontSize: 11, color: C.err, padding: '0 2px 6px' } }, error),
        notice === '' ? null : h('div', { key: 'note', role: 'status', style: { fontSize: 11, color: C.ok, padding: '0 2px 6px' } }, notice),
        vendors.length === 0 ? h(EmptyState, { key: 'empty', text: '还没有产品目录', actionLabel: '刷新', onAction: function () { window.location.reload() } }) : null,
        vendors.length > 0 && vendorsView.length === 0 ? h('div', { key: 'nomatch', role: 'status', style: { fontSize: 11.5, color: C.text2, padding: '8px 2px' } }, '没有匹配的产品' + (onlyReady ? '（当前只看已就绪）' : '')) : null,
        vendorsView.map(function (vendor) {
          const expanded = open[vendor.id] !== false
          const ready = vendor.products.filter(function (product) { return product.state === 'ready' }).length
          return h('div', { key: vendor.id, style: { border: '1px solid ' + S.hairline, borderRadius: 10, marginBottom: 8, overflow: 'hidden' } }, [
            h('div', {
              key: 'vh',
              onClick: function () { toggle(vendor.id) },
              style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', background: S.panel, cursor: 'pointer' },
            }, [
              h('span', { key: 'ch', style: { fontSize: 10, color: C.text2, width: 10 } }, expanded ? '▾' : '▸'),
              h('span', { key: 'n', style: { fontSize: 12, fontWeight: 600 } }, String(vendor.name_zh || vendor.name)),
              h('span', { key: 'e', style: { fontSize: 10.5, color: C.text2, fontFamily: MONO } }, String(vendor.name)),
              h(Chip, { key: 'c', text: String(vendor.products.length) + ' 个', color: C.text2 }),
              h(Chip, { key: 'r', text: '就绪 ' + String(ready), color: ready > 0 ? C.ok : C.idle }),
              h('span', { key: 's', style: { flex: '1 1 auto' } }),
              h(Button, {
                key: 'console', size: 'xs', icon: 'open', title: '打开厂商控制台',
                onClick: function (event) { if (event && event.stopPropagation) event.stopPropagation(); window.open(String(vendor.console_root), '_blank', 'noopener') },
              }, '控制台'),
            ]),
            expanded ? h('div', { key: 'rows' }, vendor.products.map(function (product) {
              const cliState = product.state === 'cli_absent'
                ? { text: 'CLI 未安装', color: C.idle }
                : (product.state === 'needs_login' ? { text: 'CLI 待登录', color: C.warn } : { text: 'CLI 就绪', color: C.ok })
              const resState = product.query === null
                ? { text: '资源未接入', color: C.idle }
                : (product.state === 'cli_absent'
                  ? { text: '需先装 CLI', color: C.idle }
                  : (product.query.available ? { text: '可查询', color: C.ok } : { text: '需先登录', color: C.warn }))
              const result = results[product.id]
              const actionVendor = product.cli && product.cli.action_vendor ? String(product.cli.action_vendor) : String(product.cliBin)
              const action = actions.filter(function (item) {
                return item.vendor === actionVendor && (item.kind === 'install' || item.kind === 'login')
              }).slice(-1)[0]
              const actionRunning = action !== undefined && action.status === 'running'
              return h('div', { key: product.id, style: { borderTop: '1px solid ' + S.hairline, padding: '7px 10px', background: S.panel } }, [
                h('div', { key: 'row', style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) repeat(7, auto)', alignItems: 'center', gap: 8 } }, [
                  h('div', { key: 'name', style: { display: 'flex', flexDirection: 'column', minWidth: 0 } }, [
                    h('span', { key: 'n', style: { fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(product.name) + '（' + String(product.name_zh) + '）'),
                    h('span', { key: 'd', style: { fontSize: 10, color: C.text2, fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(product.cliBin) + (product.cli && product.cli.installed ? ' · ' + String(product.cli.version || '已安装') : '')),
                  ]),
                  h(Chip, { key: 'cli', text: cliState.text, color: cliState.color }),
                  h(Chip, { key: 'res', text: resState.text, color: resState.color }),
                  product.profile && product.profile.ready ? h(Chip, { key: 'pf', text: '档案就绪', color: C.ok }) : null,
                  product.cli && product.cli.installed === false && product.cli.actions && product.cli.actions.install ? h(Button, {
                    key: 'inst', size: 'xs', disabled: actionRunning, onClick: function () { runProductAction(product, 'install') },
                  }, actionRunning ? '安装中…' : '安装') : null,
                  product.cli && product.cli.installed === true && product.cli.actions && product.cli.actions.login ? h(Button, {
                    key: 'login', size: 'xs', disabled: actionRunning, onClick: function () { runProductAction(product, 'login') },
                  }, actionRunning ? '登录中…' : '登录') : null,
                  product.cli && product.cli.envKeys && product.cli.envKeys.length > 0 ? h(Button, {
                    key: 'cfg', size: 'xs', onClick: function () { setEditing(editing === product.id ? '' : product.id) },
                  }, editing === product.id ? '收起' : '配置密钥') : null,
                  product.query === null ? null : h(Button, {
                    key: 'q', size: 'xs', variant: 'primary', title: product.query.available ? '执行只读模板：' + String(product.query.label) : '需要先安装并登录 CLI',
                    onClick: function () { if (product.query.available) runQuery(product) },
                  }, busy === product.id ? '查询中…' : '查询'),
                  h(Button, {
                    key: 'c', size: 'xs', icon: 'open', title: '打开产品控制台',
                    onClick: function () { window.open(String(product.console_url), '_blank', 'noopener') },
                  }, '控制台'),
                ]),
                result === undefined ? null : (result.structured
                  ? h('div', { key: 'out', style: { marginTop: 6, border: '1px solid ' + S.hairline, borderRadius: 6, overflow: 'hidden', background: S.row } }, [
                    h('div', { key: 't', style: { display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderBottom: '1px solid ' + S.hairline } }, [
                      h('span', { key: 'n', style: { fontSize: 11, fontWeight: 600 } }, String(result.structured.title || '资源')),
                      h(Chip, { key: 'c', text: String(result.structured.rows.length) + ' 条', color: C.text2 }),
                      result.structured.truncated ? h('span', { key: 'tr', style: { fontSize: 10, color: C.warn } }, '已截断（最多 50 条）') : null,
                    ]),
                    h('div', { key: 'table', style: { display: 'flex', flexDirection: 'column' } }, [
                      h('div', {
                        key: 'hdr',
                        style: { display: 'grid', gridTemplateColumns: 'repeat(' + String(result.structured.columns.length) + ', minmax(0,1fr))', gap: 6, padding: '4px 8px', fontSize: 10, color: C.text2, background: S.panel, borderBottom: '1px solid ' + S.hairline },
                      }, result.structured.columns.map(function (column) { return h('span', { key: column.key }, String(column.label)) })),
                      result.structured.rows.map(function (row, index) {
                        return h('div', {
                          key: 'r' + String(index),
                          style: { display: 'grid', gridTemplateColumns: 'repeat(' + String(result.structured.columns.length) + ', minmax(0,1fr))', gap: 6, padding: '4px 8px', fontSize: 10.5, borderTop: index === 0 ? 'none' : '1px solid ' + S.hairline },
                        }, result.structured.columns.map(function (column) {
                          return h('span', { key: column.key, title: String(row[column.key] || ''), style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, String(row[column.key] || '—'))
                        }))
                      }),
                    ]),
                  ])
                  : h('pre', {
                    key: 'out',
                    style: { margin: '6px 0 0', padding: 7, background: S.row, border: '1px solid ' + S.hairline, borderRadius: 6, fontSize: 10, lineHeight: '15px', color: C.text2, maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
                  }, String(result.ok === false ? (result.error || '查询失败') : (Array.isArray(result.stdout) ? result.stdout.join('\n') : String(result.stdout || ''))).slice(0, 1200) || '（无输出）')),
                editing === product.id ? h('div', { key: 'cfg', style: { marginTop: 6, padding: 8, border: '1px solid ' + S.hairline, borderRadius: 6, background: S.row, display: 'flex', flexDirection: 'column', gap: 6 } }, [
                  h('div', { key: 't', style: { fontSize: 10.5, color: C.text2 } }, '写入档案 ' + String(product.profile.id) + '（留空表示不修改；值不回显）'),
                  (product.cli && product.cli.envKeys ? product.cli.envKeys : []).map(function (key) {
                    const fieldKey = product.id + '|' + key
                    return h('div', { key: key, style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
                      h('code', { key: 'k', style: { fontFamily: MONO, fontSize: 10.5, width: 220, flex: '0 0 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: key }, key),
                      h('input', {
                        key: 'v', type: 'password', value: draft[fieldKey] || '', placeholder: '留空表示不修改', autocomplete: 'off',
                        onChange: function (event) { setDraft(Object.assign({}, draft, { [fieldKey]: event.target.value })) },
                        style: { flex: '1 1 auto', height: 24, padding: '0 7px', fontSize: 11, fontFamily: MONO, border: '1px solid ' + C.border, borderRadius: 5, background: C.bg, color: C.text },
                      }),
                    ])
                  }),
                  h('div', { key: 'ops', style: { display: 'flex', gap: 6 } }, [
                    h(Button, { key: 'save', size: 'xs', variant: 'primary', onClick: function () { saveKeys(product) } }, '保存密钥'),
                    h(Button, { key: 'cancel', size: 'xs', onClick: function () { setEditing(''); setDraft({}) } }, '取消'),
                  ]),
                ]) : null,
                action === undefined ? null : h(ActionProgress, { key: 'prog', action: action }),
              ])
            })) : null,
          ])
        }),
      ])
    }

    // -------------------------------------------------------------- panel

    function HubSummary() {
      return h('div', { style: { fontSize: 12, color: C.text2 } }, '专家 · 技能 · 连接器，一个入口看全。')
    }

    function HubPanel(props) {
      if (props && props.view === 'summary') return h(HubSummary, null)
      const embedded = Boolean(props && props.view === 'page')

      const seed = props && props.previewData ? props.previewData : null
      const [machine, refreshMachine] = useMachine(seed ? seed.machine || null : null)
      const [tab, setTab] = useState(props && props.previewTab ? String(props.previewTab) : 'connectors')
      const [credFocus, setCredFocus] = useState('')
      const [status, setStatus] = useState(seed ? seed.status || null : null)
      const [experts, setExperts] = useState(seed ? seed.experts || null : null)
      const [skills, setSkills] = useState(seed ? seed.skills || null : null)
      const [mcp, setMcp] = useState(seed ? seed.mcp || null : null)
      const [toolkit, setToolkit] = useState(seed ? seed.toolkit || null : null)
      const [errors, setErrors] = useState({})
      const [loading, setLoading] = useState(seed === null)
      const [checkingCli, setCheckingCli] = useState(false)
      const [toast, setToast] = useState(null)
      const [query, setQuery] = useState('')
      const toastTimer = useRef(null)

      useEffect(function () {
        return function () { if (toastTimer.current !== null) clearTimeout(toastTimer.current) }
      }, [])

      function notify(kind, text) {
        setToast({ kind: kind, text: text })
        if (toastTimer.current !== null) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(function () { setToast(null) }, 3200)
      }

      function fetchJson(path, options) {
        return fetch(BASE + path, Object.assign({ method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store' }, options || {}))
          .then(function (response) {
            return response.json().then(function (body) {
              if (!response.ok) throw new Error((body && (body.error || body.note)) || ('HTTP ' + String(response.status)))
              return body
            })
          })
      }

      const loadAll = useCallback(function () {
        setLoading(true)
        const next = {}
        return Promise.all([
          fetchJson('/status').then(setStatus).catch(function (cause) { next.status = '状态读取失败：' + (cause && cause.message ? cause.message : '未知') }),
          fetchJson('/experts').then(setExperts).catch(function () { setExperts({ ok: false, items: [] }) }),
          fetchJson('/skills').then(setSkills).catch(function () { setSkills({ ok: false, items: [] }) }),
          fetchJson('/mcp').then(setMcp).catch(function () { setMcp({ ok: false, items: [] }) }),
          fetchJson('/toolkit').then(setToolkit).catch(function () { setToolkit({ ok: false, cli: [], mcp: [] }) }),
        ]).then(function () { setErrors(next); setLoading(false) })
      }, [])

      useEffect(function () { if (seed === null) loadAll() }, [seed, loadAll])

      const providers = status && Array.isArray(status.providers) ? status.providers : []
      const summary = status && status.summary ? status.summary : { providers: providers.length, configured: 0, tools: 0 }
      const configPath = status && typeof status.config_path === 'string' ? status.config_path : ''
      const expertItems = experts && Array.isArray(experts.items) ? experts.items : []
      const recommendedExperts = experts && Array.isArray(experts.recommended) ? experts.recommended : []
      const expertSources = experts && Array.isArray(experts.sources) ? experts.sources : []
      const [libSource, setLibSource] = useState('all')
      const [libLimit, setLibLimit] = useState(18)
      const [expertQuery, setExpertQuery] = useState('')
      const [expertCategory, setExpertCategory] = useState('all')
      const [installedOpen, setInstalledOpen] = useState(false)
      const expertKeyword = expertQuery.trim().toLowerCase()
      const filteredRecommended = recommendedExperts.filter(function (expert) {
        if (libSource === 'builtin' && expert.source !== undefined) return false
        if (libSource === 'community' && expert.source === undefined) return false
        if (expertCategory !== 'all' && expert.category !== expertCategory) return false
        if (expertKeyword === '') return true
        return (String(expert.name) + ' ' + String(expert.tagline) + ' ' + String(expert.description) + ' ' + (expert.tags || []).join(' ')).toLowerCase().indexOf(expertKeyword) !== -1
      })
      const builtinRecommended = recommendedExperts.filter(function (expert) { return expert.source === undefined }).length
      const communityRecommended = recommendedExperts.length - builtinRecommended
      const baseRecommended = recommendedExperts.filter(function (expert) {
        if (libSource === 'builtin' && expert.source !== undefined) return false
        if (libSource === 'community' && expert.source === undefined) return false
        if (expertKeyword === '') return true
        return (String(expert.name) + ' ' + String(expert.tagline) + ' ' + String(expert.description) + ' ' + (expert.tags || []).join(' ')).toLowerCase().indexOf(expertKeyword) !== -1
      })
      const categoryCounts = { all: baseRecommended.length }
      for (const expert of baseRecommended) {
        const key = expert.category || 'community'
        categoryCounts[key] = (categoryCounts[key] || 0) + 1
      }
      const visibleInstalled = expertItems.filter(function (expert) {
        if (expertKeyword === '') return true
        return (String(expert.name) + ' ' + String(expert.description) + ' ' + String(expert.id)).toLowerCase().indexOf(expertKeyword) !== -1
      })
      const skillItems = skills && Array.isArray(skills.items) ? skills.items : []
      const recommendedSkills = skills && Array.isArray(skills.recommended) ? skills.recommended : []

      function installSkill(skill) {
        fetch(BASE + '/skills/install', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ skillId: skill.id, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '创建会话失败'))
            notify('ok', '已创建会话 ' + String(body.session_id || '').slice(0, 8) + '…，在左侧确认安装')
          })
          .catch(function (cause) { notify('err', cause && cause.message ? cause.message : '创建会话失败') })
      }
      const mcpItems = mcp && Array.isArray(mcp.items) ? mcp.items : []
      const [mcpOpen, setMcpOpen] = useState({})
      const [mcpResults, setMcpResults] = useState({})
      const [mcpBusy, setMcpBusy] = useState('')

      function testMcp(row) {
        if (mcpBusy !== '') return
        setMcpBusy(String(row.rowId))
        setMcpResults(Object.assign({}, mcpResults, { [row.rowId]: { pending: true } }))
        fetch(BASE + '/mcp/test', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ rowId: row.rowId, confirm: true }),
        })
          .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body } }) })
          .then(function (result) {
            const body = result.body || {}
            setMcpResults(Object.assign({}, mcpResults, { [row.rowId]: body }))
            if (body.ok) notify('ok', '连接成功：' + String((body.tools || []).length) + ' 个工具')
            else notify('err', '连接失败：' + String(body.error || '未知原因'))
          })
          .catch(function () { notify('err', '测试请求失败') })
          .then(function () { setMcpBusy('') })
      }

      function toggleMcp(row) {
        const next = row.enabled === false
        fetch(BASE + '/mcp/toggle', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ rowId: row.rowId, enabled: next, confirm: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error(String((body && body.error) || '操作失败'))
            notify('ok', (next ? '已启用 ' : '已停用 ') + String(row.serverName || row.rowId) + (body.restart_required ? '（重启后生效）' : ''))
            loadAll()
          })
          .catch(function (cause) { notify('err', cause && cause.message ? cause.message : '操作失败') })
      }
      const cliItems = toolkit && Array.isArray(toolkit.cli) ? toolkit.cli : []
      const cliPhases = machine && machine.cli_phases ? machine.cli_phases : {}
      const catalogItems = toolkit && Array.isArray(toolkit.mcp) ? toolkit.mcp : []
      const feishuEntry = catalogItems.find(function (entry) { return entry.id === 'feishu-dsh-bundle' })
      const otherCatalog = catalogItems.filter(function (entry) { return entry.id !== 'feishu-dsh-bundle' })
      const sortedProviders = providers.slice().sort(function (a, b) {
        const ia = PROVIDER_ORDER.indexOf(a.id)
        const ib = PROVIDER_ORDER.indexOf(b.id)
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
      })
      const needle = String(query || '').trim().toLowerCase()
      function filtered(items, fields) {
        if (needle === '') return items
        return items.filter(function (item) {
          return fields.some(function (field) {
            const value = item && item[field]
            return typeof value === 'string' && value.toLowerCase().indexOf(needle) >= 0
          })
        })
      }
      const visibleExperts = filtered(expertItems, ['name', 'id', 'description'])
      const visibleSkills = filtered(skillItems, ['name', 'description', 'whenToUse', 'provider', 'source'])

      function grid(minWidth) {
        return { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(' + String(minWidth) + 'px, 1fr))', gap: 8 }
      }

      function renderConnectors() {
        return h('div', { key: 'connectors', style: { display: 'flex', flexDirection: 'column' } }, [
          h(SectionTitle, {
            key: 'mcp-t', title: 'MCP 服务器', count: mcpItems.length,
            extra: h('div', { key: 'm', style: { display: 'flex', gap: 6, alignItems: 'center' } }, [
              h('span', { key: 'c', style: { fontSize: 10, color: C.text2 } },
                '运行中 ' + String(mcpItems.filter(function (row) { return row.fiberPhase === 'active' }).length)
                + ' · 待启用 ' + String(mcpItems.filter(function (row) { return row.enabled === false }).length)
                + ' · 失败 ' + String(mcpItems.filter(function (row) { return row.fiberPhase === 'failed' }).length)),
              h(Button, { key: 'q', size: 'xs', icon: 'copy', title: '复制新增提示词', onClick: function () { copyText('请帮我添加一个 MCP 服务器：名称 = <名字>，transport = <stdio|streamable-http>，地址/命令 = <...>，鉴权 = <token|无>。').then(function (done) { if (done) notify('ok', '提示词已复制') }) } }, '新增'),
            ]),
          }),
          mcpItems.length === 0
            ? h(EmptyState, { key: 'mcp-e', icon: 'plug', text: '还没有 MCP 服务器（推荐目录在下方，已集成 7 条待启用）', actionLabel: '刷新', onAction: loadAll })
            : h('div', { key: 'mcp-l', style: { border: '1px solid ' + S.hairline, borderRadius: 12, overflow: 'hidden', background: S.row } }, [
                h('div', {
                  key: 'hdr',
                  style: {
                    display: 'grid', gridTemplateColumns: '14px 230px 88px 58px minmax(0,1fr) auto', gap: 8,
                    padding: '6px 10px', borderBottom: '1px solid ' + S.hairline, background: S.panel,
                    fontSize: 9.5, color: C.text2, letterSpacing: '0.04em',
                  },
                }, ['', '服务', '协议', '状态', '目标', '操作'].map(function (label, index) {
                  return h('span', { key: 'h' + String(index) }, label)
                })),
              ].concat(mcpItems.map(function (row) {
                return h(McpRow, {
                  key: row.rowId, row: row,
                  open: mcpOpen[row.rowId] === true,
                  busy: mcpBusy === String(row.rowId),
                  result: mcpResults[row.rowId],
                  onOpen: function (item) { setMcpOpen(Object.assign({}, mcpOpen, { [item.rowId]: !(mcpOpen[item.rowId] === true) })) },
                  onTest: testMcp,
                  onToggle: toggleMcp,
                  onCopied: function (msg) { notify('ok', msg) },
                })
              }))),
          h(SectionTitle, { key: 'saas-t', title: 'SaaS 账号', count: sortedProviders.length, extra: h('span', { key: 'n', style: { fontSize: 10.5, color: C.text2 } }, '已连接 ' + String(summary.configured) + '/' + String(summary.providers)) }),
          h('div', { key: 'saas-g', style: grid(300) },
            sortedProviders.map(function (provider) { return h(ProviderCard, { key: provider.id, provider: provider, onSaved: loadAll }) })),
          h(SectionTitle, {
            key: 'cli-t', title: '命令行工具', count: cliItems.length,
            extra: h(Button, {
              key: 'check', size: 'xs', icon: 'refresh', title: '重新探测（含可达性）',
              onClick: function () {
                setCheckingCli(true)
                fetch(BASE + '/state/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'cli.check' }) })
                  .then(function (response) { return response.json() })
                  .then(function () { return refreshMachine() })
                  .catch(function () { notify('err', '检查失败') })
                  .then(function () { setCheckingCli(false) })
              },
            }, checkingCli ? '检查中…' : '检查'),
          }),
          cliItems.length === 0
            ? h(EmptyState, { key: 'cli-e', icon: 'terminal', text: '工具集不可用（重启后加载）' })
            : CLI_CATEGORY_ORDER.map(function (category) {
                const items = cliItems.filter(function (entry) { return (entry.category || 'other') === category })
                if (items.length === 0) return null
                return h('div', { key: 'cli-g-' + category, style: { display: 'flex', flexDirection: 'column' } }, [
                  h('div', { key: 'lbl', style: { fontSize: 10.5, color: C.text2, margin: '8px 0 5px', letterSpacing: '0.03em' } }, CLI_CATEGORY_LABELS[category] + ' · ' + String(items.length)),
                  h('div', { key: 'grid', style: grid(220) },
                    items.map(function (entry) {
                      return h(CliRow, {
                        key: entry.id, entry: entry,
                        phase: cliPhases[entry.id] ? cliPhases[entry.id].phase : entry.phase,
                        onCopied: function (msg) { notify('ok', msg) },
                        onInstall: function (item) {
                          fetch(BASE + '/actions/run', {
                            method: 'POST', headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ vendor: item.id, kind: 'install', confirm: true }),
                          }).then(function (r) { return r.json() }).then(function (body) {
                            if (body && body.ok) notify('ok', '安装已开始：' + String(item.bin))
                            else notify('err', '安装未启动：' + String((body && body.error) || '未知原因'))
                          }).catch(function () { notify('err', '安装请求失败') })
                        },
                      })
                    })),
                ])
              }),
          h(SectionTitle, {
            key: 'feishu-t', title: '飞书接入（创建 → 配置 → 授权）', count: 3,
            extra: h('span', { key: 'n', style: { fontSize: 10.5, color: C.text2 } }, feishuEntry ? '官方设备授权流' : ''),
          }),
          h('div', {
            key: 'feishu-block',
            style: { border: '1px solid ' + S.hairline, borderRadius: 12, background: S.panel, padding: '10px 12px' },
          }, h(FeishuMachine, {
            snapshot: machine,
            onRefresh: refreshMachine,
          })),
          h(SectionTitle, { key: 'cat-t', title: '推荐 MCP', count: otherCatalog.length }),
          h('div', { key: 'cat-g', style: grid(280) },
            otherCatalog.map(function (entry) { return h(McpCatalogCard, { key: entry.id, entry: entry, onCopied: function (msg) { notify('ok', msg) }, onOpenCredentials: function (key) { setCredFocus(key); setTab('env') } }) })),
          h('div', { key: 'foot', style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 10.5, color: C.text2 } }, [
            h(Icon, { key: 'i', name: 'gear', size: 11 }),
            h('code', { key: 'p', style: { fontFamily: MONO, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, configPath === '' ? '%USERPROFILE%\\.connector-hub\\credentials.json' : configPath),
            h(Button, { key: 'c', size: 'xs', iconOnly: true, icon: 'copy', title: '复制凭据路径', onClick: function () { copyText(configPath).then(function (done) { if (done) notify('ok', '路径已复制') }) } }),
            h('span', { key: 's', title: '保存走同源 JSON 接口；值不回显、0600 原子写；出站仅限四个官方域名。', style: { cursor: 'help' } }, '安全说明 ⓘ'),
            h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
            errors.status ? h('span', { key: 'e', style: { color: C.err } }, errors.status) : null,
          ]),
        ])
      }

      function renderList(items, renderRow, empty, placeholder) {
        return h('div', { key: 'list', style: { display: 'flex', flexDirection: 'column', gap: 0 } }, [
          h(SearchBox, { key: 'q', value: query, placeholder: placeholder, onChange: setQuery }),
          h('div', { key: 'rows', style: { marginTop: 8, border: '1px solid ' + C.border, borderRadius: 10, overflow: 'hidden', background: C.layer2 } },
            items.length === 0 ? h(EmptyState, { icon: 'user', text: empty }) : items.map(renderRow)),
        ])
      }

      return h('div', {
        style: { height: '100%', overflow: 'auto', background: C.bg, color: C.text, padding: embedded ? '0 0 12px' : '20px 24px 36px', boxSizing: 'border-box' },
      }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' } }, [
          h('div', { key: 't', style: { fontSize: 17, fontWeight: 700 } }, '中枢'),
          h('div', { key: 's', style: { fontSize: 11, color: C.text2 } }, shortTime(status && status.generated_at) === '' ? '' : '更新于 ' + shortTime(status.generated_at)),
          h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
          h(Button, { key: 'r', size: 'xs', icon: 'refresh', title: '刷新全部', onClick: loadAll, disabled: loading }, loading ? '刷新中' : '刷新'),
          h(Button, { key: 'p', size: 'xs', icon: 'link', title: '测试 GitHub 连接', onClick: function () {
            fetchJson('/status?probe=github').then(function (body) {
              if (body.github_probe && body.github_probe.ok === true) notify('ok', 'GitHub 连通 · ' + String(body.github_probe.elapsed_ms) + 'ms')
              else notify('err', 'GitHub 连接失败：' + String((body.github_probe && body.github_probe.error) || '未知'))
            }).catch(function (cause) { notify('err', String(cause && cause.message ? cause.message : '失败')) })
          } }, '测试连接'),
        ]),
        h('div', {
          key: 'bento',
          style: {
            display: 'grid', gap: 8, marginBottom: 2,
            gridTemplateColumns: 'minmax(200px, 1.5fr) repeat(3, minmax(92px, 1fr))',
          },
        }, [
          h('div', {
            key: 'status-tile',
            style: {
              gridRow: 'span 1', border: '1px solid ' + S.hairline, borderRadius: 14,
              background: S.accentSoft, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6,
            },
          }, [
            h('div', { key: 'l', style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.5, color: C.text2 } }, [
              h(Icon, { key: 'i', name: 'plug', size: 11 }), h('span', { key: 't' }, '连接状态'),
            ]),
            h('div', { key: 'v', style: { display: 'flex', alignItems: 'baseline', gap: 8 } }, [
              h('span', {
                key: 'n',
                style: { fontSize: 24, fontWeight: 600, fontFamily: MONO, letterSpacing: '-0.5px', fontVariantNumeric: 'tabular-nums', lineHeight: '26px', color: summary.configured > 0 ? C.text : C.warn },
              }, String(summary.configured) + '/' + String(summary.providers)),
              h('span', { key: 's', style: { fontSize: 10.5, color: C.text2 } }, 'SaaS 已连接'),
            ]),
            h('div', { key: 'dots', style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              sortedProviders.map(function (provider) {
                const b = badgeOf(provider)
                return h('span', {
                  key: provider.id, title: String(provider.detail || ''),
                  style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: C.text2 },
                }, [h('span', { key: 'd', style: { width: 6, height: 6, borderRadius: 999, background: b.color } }), h('span', { key: 'n' }, String(provider.title || provider.id))])
              })),
          ]),
          h(Tile, {
            key: 'mcp', label: 'MCP 待启用',
            value: String(mcpItems.filter(function (row) { return row.enabled === false }).length),
            hint: String(mcpItems.length) + ' 条已装入',
            tone: mcpItems.some(function (row) { return row.enabled === false }) ? C.warn : C.ok,
            bg: mcpItems.some(function (row) { return row.enabled === false }) ? S.warnSoft : S.panel,
          }),
          h(Tile, {
            key: 'cli', label: 'CLI 就绪',
            value: String(cliItems.filter(function (entry) { return entry.detected && entry.detected.installed === true }).length) + '/' + String(cliItems.length),
            hint: '--version 探测',
            tone: C.text,
          }),
          h(Tile, {
            key: 'expert', label: '专家 · 技能',
            value: String(expertItems.length) + ' · ' + String(skillItems.length),
            hint: '角色 · SKILL.md',
            tone: C.text,
          }),
        ]),
        h('div', { key: 'tabs', role: 'tablist', style: { display: 'flex', gap: 2, margin: '10px 0 2px', borderBottom: '1px solid ' + C.border } },
          TABS.map(function (entry) {
            const active = entry.id === tab
            const count = (function () {
              if (entry.id === 'connectors') return providers.length + mcpItems.length
              if (entry.id === 'experts') return expertItems.length
              if (entry.id === 'skills') return skillItems.length
              if (entry.id === 'env') return seed && seed.env && Array.isArray(seed.env.vendors) ? seed.env.vendors.length : 0
              if (entry.id === 'channels') return seed && seed.channels && Array.isArray(seed.channels.channels) ? seed.channels.channels.length : 0
              if (entry.id === 'deps') return seed && seed.deps && Array.isArray(seed.deps.items) ? seed.deps.items.length : 0
              if (entry.id === 'office') return seed && seed.office && Array.isArray(seed.office.engines) ? seed.office.engines.length : 0
              if (entry.id === 'ops') return seed && seed.logs && seed.logs.stats ? Number(seed.logs.stats.total) || 0 : 0
              return seed && seed.vendors && Array.isArray(seed.vendors.vendors) ? seed.vendors.vendors.length : 0
            })()
            return h('button', {
              key: entry.id, role: 'tab', type: 'button', 'aria-selected': active,
              onClick: function () { setTab(entry.id); setQuery('') },
              style: {
                padding: '7px 12px', border: 'none', background: 'transparent',
                borderBottom: '2px solid ' + (active ? C.brand : 'transparent'),
                color: active ? C.text : C.text2, fontWeight: active ? 600 : 400,
                fontSize: 12.5, cursor: 'pointer', font: 'inherit', display: 'inline-flex', gap: 5, alignItems: 'center',
              },
            }, [h('span', { key: 'l' }, entry.label), h('span', { key: 'c', style: { fontSize: 10, color: C.text2 } }, String(count))])
          })),
        h('div', { key: 'body', style: { paddingTop: 4 } }, [
          tab === 'connectors' ? renderConnectors() : null,
          tab === 'experts' ? h('div', { key: 'experts-wrap', style: { display: 'flex', flexDirection: 'column' } }, [
            h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0 7px', flexWrap: 'wrap' } }, [
              h('span', { key: 't', style: { fontSize: 13, fontWeight: 600 } }, '角色库'),
              h('span', { key: 's', style: { fontSize: 10.5, color: C.text2 } }, '复制 Prompt，或直接激活为会话'),
              h('span', { key: 'sp', style: { flex: '1 1 auto' } }),
              h(Chip, { key: 'total', text: '共 ' + String(recommendedExperts.length) + ' 个', color: C.text2 }),
              h(Chip, { key: 'b', text: '内置 ' + String(builtinRecommended), color: C.text2 }),
              h(Chip, { key: 'c', text: '社区 ' + String(communityRecommended), color: C.text2 }),
            ]),
            h('div', { key: 'tools', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 7 } }, [
              h('div', { key: 'q', style: { width: 236 } }, h(SearchBox, {
                value: expertQuery, placeholder: '搜索角色 / 标签 / 描述',
                onChange: function (value) { setExpertQuery(value); setLibLimit(18) },
              })),
              h(Button, { key: 'all', size: 'xs', variant: libSource === 'all' ? 'primary' : 'secondary', onClick: function () { setLibSource('all'); setLibLimit(18) } }, '全部'),
              h(Button, { key: 'bi', size: 'xs', variant: libSource === 'builtin' ? 'primary' : 'secondary', onClick: function () { setLibSource('builtin'); setLibLimit(18) } }, '内置'),
              h(Button, { key: 'co', size: 'xs', variant: libSource === 'community' ? 'primary' : 'secondary', onClick: function () { setLibSource('community'); setLibLimit(18) } }, '社区'),
              expertSources.length === 0 ? null : h('span', {
                key: 'src', title: expertSources.map(function (source) { return source.name + ' · ' + source.license }).join('\n'),
                style: { fontSize: 9.5, color: C.text2, marginLeft: 2 },
              }, expertSources.map(function (source) { return String(source.name) + ' · ' + String(source.license) }).join('  |  ')),
            ]),
            h('div', { key: 'cats', style: { display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginBottom: 8 } },
              EXPERT_CATEGORY_CHIPS.map(function (chip) {
                const count = categoryCounts[chip.id] || 0
                return h(Button, {
                  key: chip.id, size: 'xs', variant: expertCategory === chip.id ? 'primary' : 'ghost',
                  disabled: chip.id !== 'all' && count === 0,
                  onClick: function () { setExpertCategory(chip.id); setLibLimit(18) },
                }, chip.label + ' ' + String(count))
              })),
            recommendedExperts.length === 0 ? h(EmptyState, { key: 'empty', text: '角色库为空', actionLabel: '刷新', onAction: function () { window.location.reload() } }) : null,
            recommendedExperts.length > 0 && filteredRecommended.length === 0 ? h('div', { key: 'nomatch', role: 'status', style: { fontSize: 11.5, color: C.text2, padding: '8px 2px' } }, '没有匹配的角色，试试清空搜索或切换分类。') : null,
            h('div', { key: 'rec-g', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(228px, 1fr))', gap: 8 } },
              filteredRecommended.slice(0, libLimit).map(function (expert) {
                return h(ExpertPromptCard, {
                  key: expert.id, expert: expert,
                  onCopied: function (msg) { notify('ok', msg) },
                  onActivate: function (item) {
                    fetch(BASE + '/experts/activate', {
                      method: 'POST', headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ expertId: item.id, confirm: true }),
                    }).then(function (r) { return r.json() }).then(function (body) {
                      if (body && body.ok) notify('ok', '已创建会话 ' + String(body.session_id || '').slice(0, 8) + '…，在左侧打开')
                      else notify('err', '激活失败：' + String((body && body.error) || '未知原因'))
                    }).catch(function () { notify('err', '激活请求失败') })
                  },
                })
              })),
            filteredRecommended.length <= libLimit ? null : h('div', { key: 'more', style: { display: 'flex', justifyContent: 'center', padding: '8px 0 4px' } },
              h(Button, { size: 'xs', onClick: function () { setLibLimit(libLimit + 18) } }, '显示更多（还有 ' + String(filteredRecommended.length - libLimit) + ' 个）')),
            h('div', { key: 'installed', style: { marginTop: 8, borderTop: '1px solid ' + S.hairline, paddingTop: 6 } }, [
              h(Button, {
                key: 'toggle', size: 'xs', variant: 'ghost',
                onClick: function () { setInstalledOpen(!installedOpen) },
              }, (installedOpen ? '收起' : '展开') + ' 已安装角色预设 ' + String(expertItems.length)),
              installedOpen ? (visibleInstalled.length === 0
                ? h('div', { key: 'none', style: { fontSize: 11, color: C.text2, padding: '6px 2px' } }, '没有匹配的已安装预设')
                : h('div', { key: 'rows', style: { marginTop: 4 } }, visibleInstalled.map(function (expert) {
                  return h(ExpertRow, { key: String(expert.id || expert.name), expert: expert, onCopied: function (msg) { notify('ok', msg) } })
                }))) : null,
            ]),
          ]) : null,
          tab === 'skills' ? h('div', { key: 'skills-wrap', style: { display: 'flex', flexDirection: 'column' } }, [
            recommendedSkills.length === 0 ? null : h(SectionTitle, { key: 'rec-t', title: '推荐技能（官方 / 可安装）', count: recommendedSkills.length }),
            recommendedSkills.length === 0 ? null : h('div', { key: 'rec-g', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8, marginBottom: 8 } },
              recommendedSkills.map(function (skill) {
                return h(SkillCatalogCard, { key: skill.id, skill: skill, onCopied: function (msg) { notify('ok', msg) }, onInstall: installSkill })
              })),
            h(SectionTitle, { key: 'inst-t', title: '已安装技能', count: skillItems.length }),
            renderList(visibleSkills, function (skill) {
              return h(SkillRow, { key: String(skill.name), skill: skill, onCopied: function (msg) { notify('ok', msg) } })
            }, '还没有可用技能', '搜索技能（名称 / 描述 / 何时使用 / 来源）'),
          ]) : null,
          tab === 'env' ? h(EnvPanel, {
            key: 'env',
            focusKey: credFocus,
            data: seed ? seed.env || null : null,
            storeData: seed ? seed.store || null : null,
            templatesData: seed ? seed.templates || null : null,
          }) : null,
          tab === 'vendors' ? h(VendorsPanel, { key: 'vendors', data: seed ? seed.vendors || null : null }) : null,
          tab === 'products' ? h(ProductsPanel, { key: 'products', data: seed ? seed.products || null : null, initialResults: seed ? seed.productsResults || null : null }) : null,
          tab === 'deps' ? h(DepsPanel, { key: 'deps', data: seed ? seed.deps || null : null, initialVerify: seed ? seed.depsVerify || null : null, onCopied: function (msg) { notify('ok', msg) } }) : null,
          tab === 'office' ? h(OfficePanel, { key: 'office', data: seed ? seed.office || null : null, initialSchema: seed ? seed.officeSchema || null : null, initialNative: seed ? seed.nativeTables || null : null, initialNativeTable: seed ? seed.nativeTable || null : null, onCopied: function (msg) { notify('ok', msg) } }) : null,
          tab === 'ops' ? h(OpsPanel, { key: 'ops', versions: seed ? seed.versions || null : null, logs: seed ? seed.logs || null : null, onCopied: function (msg) { notify('ok', msg) } }) : null,
          tab === 'channels' ? h(ChannelsPanel, { key: 'channels', data: seed ? seed.channels || null : null, initialForm: seed ? seed.channelForm || '' : '' }) : null,
        ]),
        h(Toast, { key: 'toast', toast: toast }),
      ].filter(Boolean))
    }

    function Toast(props) {
      if (props.toast === null || props.toast === undefined) return null
      const ok = props.toast.kind === 'ok'
      return h('div', {
        role: 'status', 'aria-live': 'polite',
        style: {
          position: 'sticky', bottom: 0, marginTop: 10, alignSelf: 'flex-start',
          border: '1px solid ' + (ok ? C.ok : C.err), background: C.layer2, color: ok ? C.text : C.err,
          borderRadius: 7, padding: '5px 10px', fontSize: 11.5, boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
        },
      }, props.toast.text)
    }

    function HubIcon() {
      return h('svg', {
        width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, [
        h('circle', { key: 'c', cx: 12, cy: 12, r: 3.2 }),
        h('path', { key: 'n', d: 'M12 3v3.2M12 17.8V21M3 12h3.2M17.8 12H21' }),
      ])
    }

    // --------------------------------------------------------------- apply

    function apply(ctx) {
      try {
        ctx.effect(function () {
          return ctx.slots.inject('shell.overlay', function () {
            return ctx.slots.register({ name: 'shell.overlay', id: 'connector-credential-popup', order: 100 }, CredentialPopupSafe)
          })
        }, 'connector-hub: credential popup overlay')
      } catch (error) { /* overlay slot 可能不存在 */ }

      try {
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.panellist', function () {
            return ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 60, locale: NS, label: function () { return '中枢' } }, HubIcon)
          })
        }, 'connector-hub: sidebar entry')
      } catch (error) { /* 单个注册失败不影响其它 */ }

      try {
        ctx.effect(function () {
          return ctx.slots.inject('main', function () {
            return ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, HubPanel)
          })
        }, 'connector-hub: main panel')
      } catch (error) { /* 同上 */ }

      try {
        ctx.effect(function () {
          return ctx.slots.inject('plugins.bundle.config', function () {
            return ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-connector-hub', locale: NS }, HubPanel)
          })
        }, 'connector-hub: bundle config')
      } catch (error) { /* 插件页可能不存在 */ }

      try {
        ctx.effect(function () {
          function onKeyDown(event) {
            if (event === null || event === undefined) return
            if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            if (!/^[1-4]$/.test(String(event.key))) return
            const active = document.activeElement
            const tag = active && active.tagName ? String(active.tagName).toUpperCase() : ''
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
            const providerId = PROVIDER_ORDER[Number(event.key) - 1]
            if (AUTH_PAGES[providerId] === undefined) return
            event.preventDefault()
            openAuthPage(providerId)
          }
          window.addEventListener('keydown', onKeyDown)
          return function () { window.removeEventListener('keydown', onKeyDown) }
        }, 'connector-hub: auth shortcuts')
      } catch (error) { /* 快捷键是附加能力 */ }
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply: apply,
      __internals: {
        HubPanel: HubPanel, HubSummary: HubSummary, ProviderCard: ProviderCard,
        ExpertRow: ExpertRow, SkillRow: SkillRow, SkillCatalogCard: SkillCatalogCard, McpRow: McpRow, KeyRow: KeyRow, OpsPanel: OpsPanel, CredentialPopup: CredentialPopup, OfficePanel: OfficePanel,
        CliRow: CliRow, McpCatalogCard: McpCatalogCard, FeishuOneClick: FeishuOneClick, FeishuFlow: FeishuFlow, FeishuMachine: FeishuMachine,
        EnvPanel: EnvPanel, ProfilePanel: ProfilePanel, ExecPanel: ExecPanel, VendorsPanel: VendorsPanel, ChannelsPanel: ChannelsPanel,
        ExpertPromptCard: ExpertPromptCard, ProductsPanel: ProductsPanel, ActionProgress: ActionProgress, DepsPanel: DepsPanel,
        EmptyState: EmptyState, SearchBox: SearchBox, Button: Button, Icon: Icon,
        AUTH_PAGES: AUTH_PAGES, TABS: TABS,
      },
    }
  },
})

/**
 * Lazy `+ Добавить MCP` Set Generator Modal (`CreateMcpModal`)
 * for `@maximxr/dsh-project-sets`.
 *
 * Generates standard `<store>/<id>/{plugin.json, mcp_config.json}` files on disk
 * (supports both Cloud `streamable-http` URLs and Local `stdio` commands, plus
 * 1-click pasting of `mcpServers` JSON snippets from docs).
 *
 * Strictly Lazy ("Dead Plugin"): returns `null` when closed (`0` DOM, `0` state).
 */

function parseKvLines(rawText, mode = 'auto') {
  const txt = String(rawText ?? '').trim();
  if (!txt) return {};
  if (txt.startsWith('{')) {
    try {
      const obj = JSON.parse(txt);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const out = {};
        for (const [k, v] of Object.entries(obj)) {
          if (k.trim() && v !== undefined && v !== null) out[k.trim()] = String(v);
        }
        return out;
      }
    } catch {}
  }
  const out = {};
  for (const line of txt.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#')) continue;
    const eqIdx = clean.indexOf('=');
    const colIdx = clean.indexOf(':');
    let sepIdx = -1;
    if (mode === 'header') sepIdx = colIdx > 0 ? colIdx : eqIdx;
    else if (mode === 'env') sepIdx = eqIdx > 0 ? eqIdx : colIdx;
    else sepIdx = (colIdx > 0 && (eqIdx < 0 || colIdx < eqIdx)) ? colIdx : eqIdx;
    if (sepIdx <= 0) continue;
    const key = clean.slice(0, sepIdx).trim();
    const val = clean.slice(sepIdx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function parseArgsText(rawText) {
  const txt = String(rawText ?? '').trim();
  if (!txt) return [];
  if (txt.startsWith('[')) {
    try {
      const arr = JSON.parse(txt);
      if (Array.isArray(arr)) return arr.map(x => String(x).trim()).filter(Boolean);
    } catch {}
  }
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(txt)) !== null) {
    const val = m[1] ?? m[2] ?? m[3] ?? '';
    if (val) out.push(val);
  }
  return out;
}

function formatKvLines(obj, sep = ': ') {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  return Object.entries(obj).map(([k, v]) => `${k}${sep}${String(v)}`).join('\n');
}

function suggestSetIdFromRaw(rawName, url) {
  const clean = String(rawName ?? '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (clean) return clean.slice(0, 64);
  if (url) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, '').replace(/[^A-Za-z0-9._-]+/g, '-');
      if (host) return host.slice(0, 64);
    } catch {}
  }
  return '';
}

function parseQuickMcpJson(rawText) {
  const txt = String(rawText ?? '').trim();
  if (!txt) return { ok: false, error: 'Вставьте JSON-фрагмент конфигурации MCP.' };
  let parsed;
  try {
    parsed = JSON.parse(txt);
  } catch (err) {
    return { ok: false, error: `Некорректный JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'JSON должен быть объектом.' };
  }

  let serverName = '';
  let srvObj = null;
  const mapObj = parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
    ? parsed.mcpServers
    : (parsed.servers && typeof parsed.servers === 'object' && !Array.isArray(parsed.servers) ? parsed.servers : null);

  if (mapObj) {
    const firstKey = Object.keys(mapObj)[0];
    if (!firstKey || !mapObj[firstKey] || typeof mapObj[firstKey] !== 'object') {
      return { ok: false, error: 'Внутри mcpServers не найден ни один объект сервера.' };
    }
    serverName = firstKey;
    srvObj = mapObj[firstKey];
  } else if (typeof parsed.url === 'string' || typeof parsed.serverUrl === 'string' || typeof parsed.httpUrl === 'string' || typeof parsed.command === 'string') {
    srvObj = parsed;
  } else {
    const firstKey = Object.keys(parsed)[0];
    const candidate = firstKey ? parsed[firstKey] : null;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      && (candidate.url || candidate.serverUrl || candidate.httpUrl || candidate.command)) {
      serverName = firstKey;
      srvObj = candidate;
    }
  }

  if (!srvObj) {
    return { ok: false, error: 'Не найдено ни поле url (облачный MCP), ни command (локальный MCP).' };
  }

  const url = String(srvObj.url ?? srvObj.serverUrl ?? srvObj.httpUrl ?? '').trim();
  const command = String(srvObj.command ?? '').trim();
  const transport = url ? 'streamable-http' : 'stdio';
  const mode = srvObj.force_all_tools_eager === true || srvObj.forceAllToolsEager === true
    ? 'eager'
    : (MCP_MODE_NAMES[srvObj.mode ?? srvObj.loadingMode] ? (srvObj.mode ?? srvObj.loadingMode) : '');

  return {
    ok: true,
    setId: suggestSetIdFromRaw(serverName, url),
    serverName: serverName || suggestSetIdFromRaw('', url),
    transport,
    url,
    headersText: formatKvLines(srvObj.headers, ': '),
    command,
    argsText: Array.isArray(srvObj.args)
      ? srvObj.args.map(a => {
          const s = String(a);
          return /[\s"']/.test(s) ? JSON.stringify(s) : s;
        }).join('\n')
      : String(srvObj.args ?? ''),
    envText: formatKvLines(srvObj.env, '='),
    cwd: String(srvObj.cwd ?? ''),
    mode,
  };
}

function CreateMcpModal({
  open,
  storeDirs = [],
  projectPath = '',
  defaultMcpMode = 'brief',
  onCreated,
  onClose,
}) {
  if (!open) return null;
  return h(CreateMcpModalContent, {
    storeDirs,
    projectPath,
    defaultMcpMode,
    onCreated,
    onClose,
  });
}

function CreateMcpModalContent({
  storeDirs = [],
  projectPath = '',
  defaultMcpMode = 'brief',
  onCreated,
  onClose,
}) {
  const [storeDir, setStoreDir] = useState(() => storeDirs[0] || '');
  const [transport, setTransport] = useState('streamable-http');
  const [setId, setSetId] = useState('');
  const [serverName, setServerName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState(defaultMcpMode || 'brief');
  const [activation, setActivation] = useState(projectPath ? 'project' : 'global');

  const [url, setUrl] = useState('');
  const [headersText, setHeadersText] = useState('');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envText, setEnvText] = useState('');
  const [cwd, setCwd] = useState('');

  const [jsonSnippet, setJsonSnippet] = useState('');
  const [jsonMsg, setJsonMsg] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const pointerDownOnBackdropRef = useRef(false);

  useEffect(() => {
    if (!storeDir && storeDirs.length > 0) setStoreDir(storeDirs[0]);
  }, [storeDir, storeDirs]);

  const isDirty = Boolean(
    setId.trim()
    || serverName.trim()
    || description.trim()
    || url.trim()
    || headersText.trim()
    || command.trim()
    || argsText.trim()
    || envText.trim()
    || cwd.trim()
    || jsonSnippet.trim(),
  );

  const requestDismiss = useCallback(() => {
    if (saving) return;
    if (isDirty && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      const ok = window.confirm('Закрыть окно и отменить создание MCP-набора? Введённые поля не сохранятся.');
      if (!ok) return;
    }
    onClose();
  }, [saving, isDirty, onClose]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onKeyDown = ev => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        requestDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [requestDismiss]);

  const handleApplyJson = useCallback(() => {
    setErr('');
    setJsonMsg('');
    const parsed = parseQuickMcpJson(jsonSnippet);
    if (!parsed.ok) {
      setErr(parsed.error);
      return;
    }
    if (parsed.setId && !setId.trim()) setSetId(parsed.setId);
    if (parsed.serverName && !serverName.trim()) setServerName(parsed.serverName);
    setTransport(parsed.transport);
    if (parsed.transport === 'streamable-http') {
      setUrl(parsed.url);
      if (parsed.headersText) setHeadersText(parsed.headersText);
    } else {
      setCommand(parsed.command);
      setArgsText(parsed.argsText);
      if (parsed.envText) setEnvText(parsed.envText);
      if (parsed.cwd) setCwd(parsed.cwd);
    }
    if (parsed.mode) setMode(parsed.mode);
    setJsonMsg('JSON распознан и подставлен в поля ниже.');
  }, [jsonSnippet, setId, serverName]);

  const effectiveSetId = setId.trim() || suggestSetIdFromRaw(serverName, url);
  const effectiveServerName = serverName.trim() || effectiveSetId || 'mcp-server';

  const previewText = useMemo(() => {
    const cleanHeaders = parseKvLines(headersText, 'header');
    const cleanEnv = parseKvLines(envText, 'env');
    const cleanArgs = parseArgsText(argsText);
    const srv = transport === 'streamable-http'
      ? {
          url: url.trim() || 'https://example.com/mcp',
          ...(Object.keys(cleanHeaders).length > 0 ? { headers: cleanHeaders } : {}),
        }
      : {
          command: command.trim() || 'npx',
          args: cleanArgs,
          ...(Object.keys(cleanEnv).length > 0 ? { env: cleanEnv } : {}),
          ...(cwd.trim() ? { cwd: cwd.trim() } : {}),
        };
    if (mode === 'eager') srv.force_all_tools_eager = true;
    else srv.mode = mode;

    const pluginDoc = {
      name: effectiveSetId || 'my-mcp',
      ...(description.trim() ? { description: description.trim() } : {}),
      version: '1.0.0',
      disabled: false,
    };
    const mcpDoc = { mcpServers: { [effectiveServerName]: srv } };
    return `// plugin.json\n${JSON.stringify(pluginDoc, null, 2)}\n\n// mcp_config.json\n${JSON.stringify(mcpDoc, null, 2)}`;
  }, [effectiveSetId, effectiveServerName, description, transport, url, headersText, command, argsText, envText, cwd, mode]);

  const handleSubmit = useCallback(async ev => {
    ev.preventDefault();
    if (saving) return;
    setErr('');
    if (!storeDir) {
      setErr('Сначала подключите хотя бы одну папку хранилища типа «плагины».');
      return;
    }
    if (!effectiveSetId) {
      setErr('Укажите ID набора (например context7 или my-cloud-mcp).');
      return;
    }
    setSaving(true);
    try {
      const payload = await createMcpSetRequest({
        storeDir,
        setId: effectiveSetId,
        serverName: effectiveServerName,
        description: description.trim(),
        transport,
        mode,
        activation,
        ...(activation === 'project' && projectPath ? { project: projectPath } : {}),
        ...(transport === 'streamable-http'
          ? { url: url.trim(), headers: parseKvLines(headersText, 'header') }
          : {
              command: command.trim(),
              args: parseArgsText(argsText),
              env: parseKvLines(envText, 'env'),
              cwd: cwd.trim(),
            }),
      });
      onCreated(payload);
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  }, [saving, storeDir, effectiveSetId, effectiveServerName, description, transport, mode, activation, projectPath, url, headersText, command, argsText, envText, cwd, onCreated]);

  return h('div', {
    className: 'psx-modal-backdrop',
    onPointerDown: ev => {
      pointerDownOnBackdropRef.current = ev.target === ev.currentTarget;
    },
    onMouseDown: ev => {
      pointerDownOnBackdropRef.current = ev.target === ev.currentTarget;
    },
    onClick: ev => {
      const started = pointerDownOnBackdropRef.current;
      pointerDownOnBackdropRef.current = false;
      if (started && ev.target === ev.currentTarget) requestDismiss();
    },
  },
    h('form', {
      className: 'psx-modal-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Создать новый MCP-набор',
      onSubmit: handleSubmit,
      onClick: ev => ev.stopPropagation(),
    },
      h('div', { className: 'psx-modal-head' },
        h('div', { className: 'psx-modal-head-main' },
          h('div', { className: 'psx-modal-kicker' },
            createMcpIconSvg('psx-menu-icon', 14),
            h('span', null, 'Генератор MCP-набора')),
          h('div', { className: 'psx-modal-chat-title' }, 'Подключить новый MCP (облачный или локальный)'),
          h('div', { className: 'psx-modal-project-line' },
            'Создаст файлы plugin.json + mcp_config.json в папке хранилища и сразу подключит набор.')),
        h('button', {
          type: 'button',
          className: 'psx-modal-close',
          'aria-label': 'Закрыть',
          title: 'Закрыть (Esc)',
          onClick: requestDismiss,
        }, '✕')),

      h('div', { className: 'psx-modal-body' },
        err ? h('div', { className: 'psx-error' }, `⚠ ${err}`) : null,
        jsonMsg ? h('div', { className: 'psx-ok' }, `✓ ${jsonMsg}`) : null,

        h('div', { className: 'psx-card', style: { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
            h('span', { className: 'psx-field-label' }, 'Быстрая вставка JSON из документации (необязательно)'),
            h('button', {
              type: 'button',
              className: 'psx-btn psx-btn-xs',
              disabled: !jsonSnippet.trim() || saving,
              onClick: handleApplyJson,
            }, '✨ Распознать JSON')),
          h('textarea', {
            className: 'psx-textarea',
            value: jsonSnippet,
            placeholder: '{"mcpServers": {"context7": {"url": "https://mcp.context7.com/mcp"}}}',
            'aria-label': 'Быстрая вставка JSON MCP',
            onChange: ev => setJsonSnippet(ev.target.value),
          })),

        h('div', { className: 'psx-transport-tabs', role: 'tablist', 'aria-label': 'Тип подключения MCP' },
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': transport === 'streamable-http',
            className: `psx-transport-tab ${transport === 'streamable-http' ? 'active' : ''}`,
            onClick: () => setTransport('streamable-http'),
          }, '☁️ Облачный (HTTP / SSE URL)'),
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': transport === 'stdio',
            className: `psx-transport-tab ${transport === 'stdio' ? 'active' : ''}`,
            onClick: () => setTransport('stdio'),
          }, '💻 Локальный (Stdio команда)')),

        h('div', { className: 'psx-form-grid' },
          h('label', { className: 'psx-field' },
            h('span', { className: 'psx-field-label' }, 'Папка хранилища *'),
            h('select', {
              className: 'psx-select-full',
              value: storeDir,
              onChange: ev => setStoreDir(ev.target.value),
            }, ...(storeDirs.length > 0
              ? storeDirs.map(dir => h('option', { key: dir, value: dir }, dir))
              : [h('option', { value: '' }, '— нет подключённых папок «плагины» —')]))),
          h('label', { className: 'psx-field' },
            h('span', { className: 'psx-field-label' }, 'ID набора (имя папки) *'),
            h('input', {
              className: 'psx-input',
              type: 'text',
              value: setId,
              placeholder: 'context7',
              onChange: ev => setSetId(ev.target.value),
            })),
          h('label', { className: 'psx-field' },
            h('span', { className: 'psx-field-label' }, 'Имя сервера MCP (необяз.)'),
            h('input', {
              className: 'psx-input',
              type: 'text',
              value: serverName,
              placeholder: effectiveSetId || 'my-mcp',
              onChange: ev => setServerName(ev.target.value),
            })),
          h('label', { className: 'psx-field' },
            h('span', { className: 'psx-field-label' }, 'Описание (необяз.)'),
            h('input', {
              className: 'psx-input',
              type: 'text',
              value: description,
              placeholder: 'Поиск актуальной документации библиотек',
              onChange: ev => setDescription(ev.target.value),
            }))),

        transport === 'streamable-http'
          ? h('div', { className: 'psx-form-grid' },
              h('label', { className: 'psx-field' },
                h('span', { className: 'psx-field-label' }, 'URL облачного MCP-сервера *'),
                h('input', {
                  className: 'psx-input',
                  type: 'url',
                  value: url,
                  placeholder: 'https://mcp.example.com/mcp',
                  onChange: ev => setUrl(ev.target.value),
                })),
              h('label', { className: 'psx-field' },
                h('span', { className: 'psx-field-label' }, 'HTTP-заголовки (строка Ключ: Значение, необяз.)'),
                h('textarea', {
                  className: 'psx-textarea',
                  value: headersText,
                  placeholder: 'Authorization: Bearer ...',
                  onChange: ev => setHeadersText(ev.target.value),
                })))
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
              h('div', { className: 'psx-form-grid' },
                h('label', { className: 'psx-field' },
                  h('span', { className: 'psx-field-label' }, 'Команда запуска *'),
                  h('input', {
                    className: 'psx-input',
                    type: 'text',
                    value: command,
                    placeholder: 'npx',
                    onChange: ev => setCommand(ev.target.value),
                  })),
                h('label', { className: 'psx-field' },
                  h('span', { className: 'psx-field-label' }, 'Рабочая папка cwd (необяз.)'),
                  h('input', {
                    className: 'psx-input',
                    type: 'text',
                    value: cwd,
                    placeholder: '',
                    onChange: ev => setCwd(ev.target.value),
                  }))),
              h('div', { className: 'psx-form-grid' },
                h('label', { className: 'psx-field' },
                  h('span', { className: 'psx-field-label' }, 'Аргументы (по одному в строке или через пробел)'),
                  h('textarea', {
                    className: 'psx-textarea',
                    value: argsText,
                    placeholder: '-y\n@upstash/context7-mcp',
                    onChange: ev => setArgsText(ev.target.value),
                  })),
                h('label', { className: 'psx-field' },
                  h('span', { className: 'psx-field-label' }, 'Переменные среды ENV (KEY=VALUE, необяз.)'),
                  h('textarea', {
                    className: 'psx-textarea',
                    value: envText,
                    placeholder: 'API_KEY=...',
                    onChange: ev => setEnvText(ev.target.value),
                  })))),

        h('div', { className: 'psx-form-grid' },
          h('label', { className: 'psx-field' },
            h('span', { className: 'psx-field-label' }, 'Режим подачи инструментов'),
            h('select', {
              className: 'psx-select-full',
              value: mode,
              onChange: ev => setMode(ev.target.value),
            },
              h('option', { value: 'brief' }, 'Кратко — Визитка (экономия кэша, рекомендуется)'),
              h('option', { value: 'lazy' }, 'Lazy — Только имена (максимум экономии)'),
              h('option', { value: 'eager' }, 'Полный — Eager напрямую в request.tools'))),
          h('label', { className: 'psx-field' },
            h('span', { className: 'psx-field-label' }, 'Включить после создания'),
            h('select', {
              className: 'psx-select-full',
              value: activation,
              onChange: ev => setActivation(ev.target.value),
            },
              projectPath ? h('option', { value: 'project' }, 'Включить только для этого проекта') : null,
              h('option', { value: 'global' }, 'Включить глобально (для всех проектов)'),
              h('option', { value: 'none' }, 'Не включать (только создать файлы)')))),

        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          h('button', {
            type: 'button',
            className: 'psx-btn psx-btn-xs',
            style: { alignSelf: 'flex-start' },
            onClick: () => setPreviewOpen(v => !v),
          }, previewOpen ? '▾ Скрыть будущие файлы' : '▸ Предпросмотр plugin.json и mcp_config.json'),
          previewOpen ? h('pre', { className: 'psx-pre' }, previewText) : null)),

      h('div', { className: 'psx-modal-foot' },
        h('button', {
          type: 'button',
          className: 'psx-btn',
          disabled: saving,
          onClick: requestDismiss,
        }, 'Отмена'),
        h('button', {
          type: 'submit',
          className: 'psx-btn psx-btn-create-mcp',
          disabled: saving || storeDirs.length === 0,
        }, saving ? 'Создаю…' : 'Создать и подключить'))));
}

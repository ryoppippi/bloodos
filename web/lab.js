function installLab(examples) {
  const compilerKey = 'BLOODOS_LOCAL_COMPILER_DISABLED'
  const compiler = /^[a-f0-9]{64}$/.test(compilerKey)
  const studio = $('studio')
  const preset = $('preset')
  const source = $('source')
  const stdin = $('stdin')
  const local = $('local-elf')
  const restore = $('restore-file')
  const ram = $('ram-mode')
  const launch = $('launch')
  const diagnostic = $('diagnostic')
  const encoder = new TextEncoder()
  const drafts = new Map()
  let active = { name: 'mandelbrot.elf', program: decode(examples.mandelbrot.elf), live: true }
  let capture = null
  let sequence = 0
  let working = false
  let imported = null
  let compiled = null
  let selected = preset.value

  function status(message) {
    diagnostic.textContent = message
    diagnostic.hidden = !message
    if (message) diagnostic.scrollIntoView({ block: 'nearest' })
  }

  function input() {
    return encoder.encode($('crlf').checked ? stdin.value.replace(/\n/g, '\r\n') : stdin.value)
  }

  function original() {
    return source.value === examples[selected].source
  }

  function cached() {
    return compiled && compiled.source === source.value
  }

  function refresh() {
    const size = input().length
    const useSource = !imported
    const needsBuild = useSource && !original() && !cached()
    const tooLong = needsBuild && encoder.encode(source.value).length > 16384
    const keeping = ram.value === 'keep'
    const loading = ram.value === 'restore'
    $('stdin-size').textContent = whole.format(size) + ' / 4,096 bytes'
    $('stdin-size').style.color = size > 4096 ? 'var(--amber)' : ''
    $('detach').hidden = useSource
    restore.hidden = !loading
    for (const el of studio.querySelectorAll('input, button, select, textarea')) el.disabled = working
    source.disabled = working || !useSource
    $('save-source').disabled = working || !useSource
    $('save-elf').disabled = working || needsBuild
    $('reset-source').disabled = working || !useSource || original()
    launch.disabled = working || size > 4096 || tooLong || (needsBuild && !compiler) ||
      (loading && !restore.files.length) || (keeping && (paused || stopped()))
    launch.textContent = working ? 'Working…' : needsBuild && compiler ? 'Compile & run' : 'Boot & run'
    $('lab-summary').textContent = (imported ? imported.name : selected + '.elf') + ' · ' +
      (keeping ? 'Replaces running tasks and keeps RAM files.' :
        loading ? 'Replaces this session with the selected files.' : 'Replaces this session and clears RAM files.')
    if (keeping && (paused || stopped())) $('lab-summary').textContent = 'Resume the guest or choose a different RAM option.'
    $('compiler-hint').textContent = imported ? 'Booting your ELF. The source editor is inactive.' :
      tooLong ? 'Source exceeds the 16 KiB compilation limit.' :
      compiler ? 'Edits compile on this computer. Only compile code you trust.' :
        'Examples run offline. To compile edits on your computer, start nix run . -- lab and open its local URL.'
  }

  function loadPreset() {
    const draft = drafts.get(selected)
    source.value = draft ? draft.source : examples[selected].source
    stdin.value = draft ? draft.input :
      selected === 'upper' ? 'Blood on ARM64\n' : selected === 'http' ? 'GET /health HTTP/1.0\n\n' : ''
    $('crlf').checked = draft ? draft.crlf : selected === 'http'
    source.scrollTop = 0
    source.scrollLeft = 0
    status('')
    refresh()
  }

  function readSnapshot() {
    return new Promise((resolve, reject) => {
      if (sequence === 0xffffffff) throw new Error('Reboot before exporting more files.')
      const id = sequence + 1
      const request = new Uint8Array(5)
      request[0] = 30
      new DataView(request.buffer).setUint32(1, id)
      if (capture || paused || stopped() || !send(request)) {
        reject(new Error('Resume the guest and try saving RAM again.'))
        return
      }
      sequence = id
      const timer = setTimeout(() => {
        capture = null
        showState()
        reject(new Error('The guest has not returned a snapshot. Wait for the prompt and retry.'))
      }, 12000)
      capture = {
        id,
        ready(bytes) { clearTimeout(timer); resolve(bytes) },
        cancel() { clearTimeout(timer); reject(new Error('RAM export interrupted by reboot.')) },
      }
      showState()
    })
  }

  function onFrame(tag, bytes) {
    if (tag === 'F' && bytes.length >= 9) return download('bloodos.bfs', bytes)
    if (tag !== 'S' || bytes.length < 13) throw new Error('Unexpected serial frame.')
    const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
    if (capture?.id !== id) return
    capture.ready(bytes.subarray(4))
    capture = null
    showState()
  }

  async function readFile(file, limit) {
    if (!file || !file.size || file.size > limit) {
      throw new Error('Choose a non-empty file of at most ' + whole.format(limit) + ' bytes.')
    }
    return new Uint8Array(await file.arrayBuffer())
  }

  async function binary() {
    if (imported) return readFile(imported, 131072)
    if (original()) return decode(examples[selected].elf)
    if (cached()) return compiled.bytes
    if (!compiler) throw new Error('Start the local lab to compile edits.')
    status('Compiling Blood for ARM64 on this computer…')
    const response = await fetch('/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'X-BloodOS-Lab': compilerKey },
      body: source.value,
      redirect: 'error',
      credentials: 'omit',
    })
    if (!response.ok) throw new Error((await response.text()) || 'The local compiler refused this request.')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length || bytes.length > 131072) throw new Error('Invalid compiler output.')
    compiled = { source: source.value, bytes }
    return bytes
  }

  async function run() {
    if (working || launch.disabled) return
    working = true
    refresh()
    try {
      status('Preparing the guest…')
      const program = await binary()
      const allow = Array.from($('grants').querySelectorAll('input:checked'), box => box.value)
      const image = { name: imported ? imported.name : selected + '.elf', program, input: input(), live: true, allow, requireApp: true }
      const files = ram.value === 'restore' ? await readFile(restore.files[0], 8192) :
        ram.value === 'keep' ? await readSnapshot() : undefined
      status('Checking the boot record in BloodOS…')
      const prepared = await prepare(bootRecord({ ...image, files }))
      active = image
      reboot(prepared)
      closeStudio()
      command('app')
    } catch (error) {
      status(error.message)
    } finally {
      working = false
      refresh()
      showState()
    }
  }

  $('lab-mode').textContent = compiler ? 'Local compiler' : 'Offline ELFs'
  $('lab-open').addEventListener('click', () => {
    if (capture) return
    ram.value = stopped() ? 'empty' : 'keep'
    restore.value = ''
    status('')
    refresh()
    studio.showModal()
    studio.scrollTop = 0
  })
  function closeStudio() {
    studio.close()
    if (finePointer.matches) focusKeyboard()
  }
  studio.addEventListener('cancel', event => {
    event.preventDefault()
    if (!working) closeStudio()
  })
  $('close-lab').addEventListener('click', closeStudio)
  $('save-files').addEventListener('click', async () => {
    try { download('bloodos.bfs', await readSnapshot()) } catch (error) { notify(error.message) }
  })
  preset.addEventListener('change', () => {
    drafts.set(selected, { source: source.value, input: stdin.value, crlf: $('crlf').checked })
    selected = preset.value
    imported = null
    local.value = ''
    loadPreset()
  })
  for (const el of [source, stdin, $('crlf'), restore, ram]) {
    el.addEventListener('input', () => { status(''); refresh() })
  }
  $('reset-source').addEventListener('click', () => {
    source.value = examples[selected].source
    status('')
    refresh()
  })
  $('open-elf').addEventListener('click', () => local.click())
  local.addEventListener('change', () => {
    imported = local.files[0] || null
    status('')
    refresh()
  })
  $('detach').addEventListener('click', () => {
    local.value = ''
    imported = null
    status('')
    refresh()
  })
  $('save-source').addEventListener('click', () => download(selected + '.blood', source.value, 'text/plain'))
  $('save-elf').addEventListener('click', async () => {
    try { download(imported ? 'bloodos-app.elf' : selected + '.elf', await binary()) } catch (error) { status(error.message) }
  })
  launch.addEventListener('click', run)
  loadPreset()
  return {
    onFrame,
    current: () => active,
    busy: () => working || !!capture,
    reset() {
      sequence = 0
      if (capture) capture.cancel()
      capture = null
    },
  }
}

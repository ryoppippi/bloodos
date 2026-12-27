function installWitness() {
  const dialog = $('proof')
  const replay = $('proof-run')
  const status = $('proof-status')
  const panels = [$('proof-original'), $('proof-changed')]
  const sizes = [$('size-original'), $('size-changed')]
  const toggle = $('one-byte')
  let trial

  function discard() {
    if (!trial) return
    clearTimeout(trial.timer)
    trial.worker.terminate()
    trial = null
  }

  function show(panel, bytes, first) {
    const text = new TextDecoder().decode(bytes)
    const start = text.indexOf('blood> cat b >> a')
    panel.textContent = text.slice(start)
    if (first < 0) return
    const mark = document.createElement('mark')
    mark.textContent = text[first]
    panel.replaceChildren(text.slice(start, first), mark, text.slice(first + 1))
  }

  function run() {
    discard()
    const existing = toggle.checked
    const update = (message, state) => {
      status.textContent = message
      status.dataset.state = state
    }
    function fail(message) {
      discard()
      update(message, 'error')
    }
    for (const panel of panels) panel.textContent = ''
    for (const size of sizes) size.textContent = '…'
    update('Booting two isolated ARM64 guests…', 'busy')
    try {
      const next = new Worker(workerUrl)
      trial = { worker: next, timer: setTimeout(() => fail('Replay timed out.'), 15000) }
      next.onerror = event => {
        event.preventDefault()
        if (trial?.worker === next) fail(event.message || 'Cannot start replay.')
      }
      next.onmessage = ({ data }) => {
        if (trial?.worker !== next) return
        discard()
        try {
          if (data.error) throw new Error(data.error)
          const { normal, changed } = data
          const { left, right, first } = frontend.witnessResult(normal, changed, existing)
          show(panels[0], normal, first)
          show(panels[1], changed, first)
          sizes[0].textContent = left + ' B'
          sizes[1].textContent = right + ' B'
          if (first < 0) update('Exact fit. Both kernels saved 512 bytes and every UART byte matched.', 'same')
          else update('UART byte ' + (first + 1) + ' differs. Both refused the append. Only the original kept x.', 'different')
        } catch (error) { fail(error.message) }
      }
      next.postMessage({ type: 'witness', machine: images.machine, normal: images.kernel,
        changed: decode(WITNESS_IMAGE), record: frontend.bootRecord(), keys: frontend.witnessKeys(existing) })
    } catch (error) { fail(error.message) }
  }

  $('proof-open').addEventListener('click', () => {
    dialog.showModal()
    run()
  })
  $('proof-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    discard()
    if (finePointer.matches) focusKeyboard()
  })
  toggle.addEventListener('change', run)
  replay.addEventListener('click', run)
}

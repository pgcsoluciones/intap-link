const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const source = fs.readFileSync(
  'web/src/components/shared/usePublicSectionAnchor.ts',
  'utf8'
)

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022
  }
}).outputText

function simulate({
  viewport = 780,
  sectionHeight = 300,
  anchor = 'bancos',
  hash = '#' + anchor,
  ready = true
} = {}) {
  const listeners = new Map()
  const frames = new Map()
  const timers = new Map()
  const calls = []
  let sequence = 0
  let cleanup
  let top = 1200
  let resize
  let disconnected = false

  const window = {
    innerHeight: viewport,
    visualViewport: {
      height: viewport,
      offsetTop: 0
    },
    scrollBy(options) {
      calls.push(options)
      top -= options.top
    },
    setTimeout(fn) {
      const id = ++sequence
      timers.set(id, fn)
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    addEventListener(event, fn) {
      listeners.set(event, fn)
    },
    removeEventListener(event) {
      listeners.delete(event)
    }
  }

  const node = {
    getClientRects: () => [1],
    getBoundingClientRect: () => ({
      top,
      height: sectionHeight
    })
  }

  const exports = {}

  vm.runInNewContext(compiled, {
    exports,
    require: name => {
      assert.equal(name, 'react')
      return {
        useEffect(fn) {
          cleanup = fn()
        }
      }
    },
    window,
    location: { hash },
    document: {
      body: {},
      getElementById: id =>
        id === anchor ? node : null
    },
    requestAnimationFrame(fn) {
      const id = ++sequence
      frames.set(id, fn)
      return id
    },
    cancelAnimationFrame(id) {
      frames.delete(id)
    },
    ResizeObserver: class {
      constructor(fn) { resize = fn }
      observe() { disconnected = false }
      disconnect() { disconnected = true }
    }
  })

  exports.usePublicSectionAnchor(anchor, ready)

  const flush = () => {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach(fn => fn())
  }

  return {
    calls,
    flush,
    top: () => top,
    interact: () => listeners.get('touchstart')?.(),
    shift: amount => {
      top += amount
      if (!disconnected) resize?.()
    },
    finish: () => {
      const pending = [...timers.values()]
      timers.clear()
      pending.forEach(fn => fn())
    },
    cleanup: () => cleanup?.(),
    listeners,
    timers
  }
}

for (const anchor of ['bancos', 'resenas']) {
  for (const viewport of [568, 640, 667, 844, 932]) {
    const short = simulate({
      anchor, viewport, sectionHeight: 240
    })

    short.flush()

    const expected =
      96 + (viewport - 96 - 24 - 240) / 2

    assert.equal(short.top(), expected)
    short.cleanup()

    const tall = simulate({
      anchor, viewport, sectionHeight: 1100
    })

    tall.flush()
    assert.equal(tall.top(), 96)
    tall.cleanup()
  }
}

console.log('PASS: BK/RS short and tall sections')

const late = simulate()
late.flush()
const initial = late.top()

late.shift(200)
late.flush()
assert.equal(late.top(), initial)

late.finish()
late.flush()
const before = late.calls.length
late.shift(100)
late.flush()
assert.equal(late.calls.length, before)
late.cleanup()

console.log('PASS: bounded late layout correction')

const manual = simulate()
manual.flush()
manual.interact()

const count = manual.calls.length
manual.shift(250)
manual.finish()
manual.flush()

assert.equal(manual.calls.length, count)
manual.cleanup()
assert.equal(manual.listeners.size, 0)
assert.equal(manual.timers.size, 0)

console.log('PASS: user interaction and cleanup')

for (const options of [
  { hash: '' },
  { hash: '#contacto' },
  { ready: false }
]) {
  const inactive = simulate(options)
  inactive.flush()
  assert.equal(inactive.calls.length, 0)
  inactive.cleanup()
}

console.log('PASS: normal profile navigation unchanged')
console.log('KAW-KIT-UX-01 SIMULATION PASS')

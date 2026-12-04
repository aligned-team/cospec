import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'

import { ignoreBrokenPipe, isBrokenPipe } from '../../../src/core/broken-pipe.ts'

const errno = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`write ${code}`), { code })

describe('isBrokenPipe', () => {
  test('is true only for an error whose code is EPIPE', () => {
    expect(isBrokenPipe(errno('EPIPE'))).toBe(true)
    expect(isBrokenPipe(errno('ENOSPC'))).toBe(false)
    expect(isBrokenPipe(new Error('EPIPE'))).toBe(false)
    expect(isBrokenPipe('EPIPE')).toBe(false)
    expect(isBrokenPipe(undefined)).toBe(false)
    expect(isBrokenPipe(null)).toBe(false)
  })
})

describe('ignoreBrokenPipe', () => {
  test('swallows EPIPE on every stream it is given', () => {
    const [a, b] = [new EventEmitter(), new EventEmitter()]
    ignoreBrokenPipe([a, b])
    expect(() => a.emit('error', errno('EPIPE'))).not.toThrow()
    expect(() => b.emit('error', errno('EPIPE'))).not.toThrow()
  })

  test('rethrows every other error', () => {
    const stream = new EventEmitter()
    ignoreBrokenPipe([stream])
    const enospc = errno('ENOSPC')
    expect(() => stream.emit('error', enospc)).toThrow(enospc)
    const plain = new Error('boom')
    expect(() => stream.emit('error', plain)).toThrow(plain)
  })

  test('targets process.stdout and process.stderr by default', () => {
    const before = [process.stdout.listenerCount('error'), process.stderr.listenerCount('error')]
    const known = [process.stdout.listeners('error'), process.stderr.listeners('error')]
    ignoreBrokenPipe()
    try {
      expect(process.stdout.listenerCount('error')).toBe((before[0] ?? 0) + 1)
      expect(process.stderr.listenerCount('error')).toBe((before[1] ?? 0) + 1)
    } finally {
      for (const [i, stream] of [process.stdout, process.stderr].entries()) {
        for (const listener of stream.listeners('error')) {
          if (!known[i]?.includes(listener)) stream.off('error', listener as () => void)
        }
      }
    }
  })
})

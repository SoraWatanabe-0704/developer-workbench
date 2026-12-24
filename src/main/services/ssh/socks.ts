import type { Socket } from 'node:net'
import { isIP } from 'node:net'

// Consume only the handshake, leaving any payload in the same packet buffered.
function read(socket: Socket, size: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off('readable', pull)
      socket.off('close', ended)
      socket.off('end', ended)
    }
    const ended = () => { cleanup(); reject(new Error('SOCKS client disconnected')) }
    const pull = () => {
      const chunk = socket.read(size) as Buffer | null
      if (chunk?.length === size) { cleanup(); resolve(chunk) }
      else if (socket.destroyed || socket.readableEnded) ended()
    }
    socket.on('readable', pull)
    socket.once('close', ended)
    socket.once('end', ended)
    pull()
  })
}

export function reply(socket: Socket, code: number) {
  socket.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]))
}

export async function socksTarget(socket: Socket) {
  const timer = setTimeout(() => socket.destroy(), 10000)
  try {
    const [version, count] = await read(socket, 2)
    if (version !== 5 || !count || !(await read(socket, count)).includes(0)) {
      socket.write(Buffer.from([5, 255]))
      throw new Error('Unsupported SOCKS authentication')
    }
    socket.write(Buffer.from([5, 0]))
    const [v, command, reserved, type] = await read(socket, 4)
    if (v !== 5 || reserved !== 0 || command !== 1) {
      reply(socket, 7)
      throw new Error('Only SOCKS5 CONNECT is supported')
    }
    let host = ''
    if (type === 1) host = (await read(socket, 4)).join('.')
    if (type === 3) {
      const [length] = await read(socket, 1)
      if (length) host = (await read(socket, length)).toString('utf8')
    }
    if (type === 4) {
      const ip = await read(socket, 16)
      host = Array.from({ length: 8 }, (_, i) => ip.readUInt16BE(i * 2).toString(16)).join(':')
    }
    if (!host || (!isIP(host) && !/^[a-zA-Z0-9_.-]+$/.test(host))) {
      reply(socket, 8)
      throw new Error('Invalid SOCKS address')
    }
    const port = (await read(socket, 2)).readUInt16BE(0)
    if (!port) { reply(socket, 1); throw new Error('Invalid SOCKS port') }
    return { host, port }
  } finally { clearTimeout(timer) }
}

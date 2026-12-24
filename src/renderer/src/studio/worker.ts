import { convert, delta } from './transforms'
self.onmessage = ({ data: [kind, text, opt] }) => {
  try {
    self.postMessage({ value: kind === 'diff' ? delta(text, opt) : convert(kind, text, opt) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}

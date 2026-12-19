/**
 * Byte <-> base64 helpers shared by the desktop bindings. Wails serializes a
 * Go `[]byte` as standard base64, and a JS caller hands bytes back as base64
 * text so the bridge argument is always a plain string.
 */

export function decodeBase64(data: string): Uint8Array {
  if (data === '') return new Uint8Array()
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

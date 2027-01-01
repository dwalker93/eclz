import qrcode from "qrcode-generator"

/** A QR code drawn as one SVG path, so it prints sharply. Black on white whatever the theme: scanners expect that. */
export function QrCode({ value, label, className }: { value: string; label: string; className?: string }) {
  const code = qrcode(0, "M")
  code.addData(value)
  code.make()
  const size = code.getModuleCount()
  let path = ""
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (code.isDark(row, col)) path += `M${col + 4} ${row + 4}h1v1h-1z`
    }
  }
  return (
    <svg viewBox={`0 0 ${size + 8} ${size + 8}`} role="img" aria-label={label} shapeRendering="crispEdges" className={className}>
      <rect width="100%" height="100%" fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

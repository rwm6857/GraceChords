const CHORD_SYMBOL = /^[A-G][#b]?(?:maj|min|dim|aug|sus|add|omit|no|m|M|ø|°|[0-9+#b-]|\([#b+\w,-]+\))*(?:\/[A-G][#b]?)?$/

export function optionalChordInner(symbol) {
  const match = /^\((.+)\)$/.exec(symbol)
  return match && CHORD_SYMBOL.test(match[1]) ? match[1] : null
}

export function isChordSymbol(symbol) {
  return CHORD_SYMBOL.test(symbol) || optionalChordInner(symbol) !== null
}

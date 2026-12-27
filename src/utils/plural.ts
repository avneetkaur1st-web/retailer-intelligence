/** "1 product", "2 products". The number is grouped the Indian way. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`
}

const SINGULAR_UNITS: Readonly<Record<string, string>> = {
  units: 'unit', pieces: 'piece', packs: 'pack', packets: 'packet', boxes: 'box', bottles: 'bottle',
  bags: 'bag', cans: 'can', cartons: 'carton', sets: 'set', pairs: 'pair', rolls: 'roll',
  kgs: 'kg', litres: 'litre', liters: 'liter', metres: 'metre', meters: 'meter', dozens: 'dozen',
}

/**
 * A shop's unit label for exactly one of it ("per unit", "1 pack left"). Labels
 * not known to be plurals are left as typed.
 */
export function singularUnit(label: string): string {
  return SINGULAR_UNITS[label.trim().toLowerCase()] ?? label
}

/** The label that reads correctly after a quantity. */
export function unitFor(quantity: number, label: string): string {
  // A stock movement of -1 is still one of it.
  return Math.abs(quantity) === 1 ? singularUnit(label) : label
}

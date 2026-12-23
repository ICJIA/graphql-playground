/** Converts a GraphQL response to the download formats offered in the results panel. */

// --- Flatten nested GraphQL data into rows ---

/**
 * Recursively flattens a nested object into dot-notation keys for tabular export.
 * @param {any} obj - The object to flatten.
 * @param {string} [prefix=''] - The key prefix for nested properties.
 * @returns {Record<string, any>} A flat object with dot-notation keys.
 */
export function flattenObject(obj: any, prefix = ''): Record<string, any> {
  const result: Record<string, any> = {}
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(result, flattenObject(value, path))
    } else if (Array.isArray(value)) {
      // For arrays of primitives, join them; for arrays of objects, stringify
      if (value.length > 0 && typeof value[0] === 'object') {
        result[path] = JSON.stringify(value)
      } else {
        result[path] = value.join(', ')
      }
    } else {
      result[path] = value
    }
  }
  return result
}

/**
 * Finds the first array in a GraphQL response and flattens each item into a row.
 * @param {any} data - The parsed GraphQL response data.
 * @returns {Record<string, any>[]} An array of flattened row objects.
 */
export function extractRows(data: any): Record<string, any>[] {
  if (!data) return []

  // Look for the first array in the response (e.g., data.users, data.posts)
  if (data.data && typeof data.data === 'object') {
    for (const value of Object.values(data.data)) {
      if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object') {
        return value.map((item: any) => flattenObject(item))
      }
    }
    // Single object result — wrap it
    return [flattenObject(data.data)]
  }

  if (Array.isArray(data)) {
    return data.map((item: any) => (typeof item === 'object' ? flattenObject(item) : { value: item }))
  }

  return [flattenObject(data)]
}

/**
 * Collects all unique column keys across an array of flattened row objects.
 * @param {Record<string, any>[]} rows - The flattened row objects to extract columns from.
 * @returns {string[]} An array of unique column key names.
 */
export function getColumns(rows: Record<string, any>[]): string[] {
  const cols = new Set<string>()
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      cols.add(key)
    }
  }
  return [...cols]
}

// --- Export formats ---

/**
 * Escapes a value for CSV output: quotes commas, quotes and newlines, and defuses spreadsheet formulas.
 * @param {any} value - The value to escape.
 * @returns {string} The CSV-safe string representation.
 */
export function escapeCsvField(value: any): string {
  let str = value == null ? '' : String(value)
  // A leading = + - @ makes a spreadsheet run the text as a formula
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) str = `'${str}`
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/**
 * Converts GraphQL response data to CSV format with headers and rows.
 * @param {any} data - The parsed GraphQL response data.
 * @returns {string} A CSV-formatted string, or empty string if no rows are found.
 */
export function toCsv(data: any): string {
  const rows = extractRows(data)
  if (rows.length === 0) return ''
  const columns = getColumns(rows)
  const header = columns.map(escapeCsvField).join(',')
  const body = rows.map((row) => columns.map((col) => escapeCsvField(row[col])).join(',')).join('\n')
  return `${header}\n${body}`
}

/**
 * Converts GraphQL response data to a GitHub-flavored Markdown table.
 * @param {any} data - The parsed GraphQL response data.
 * @returns {string} A Markdown table string, or a placeholder if no tabular data exists.
 */
export function toMarkdownTable(data: any): string {
  const rows = extractRows(data)
  if (rows.length === 0) return '_No tabular data_'
  const columns = getColumns(rows)
  const header = `| ${columns.join(' | ')} |`
  const separator = `| ${columns.map(() => '---').join(' | ')} |`
  const body = rows
    .map(
      (row) =>
        `| ${columns
          .map((col) => {
            const val = row[col]
            const str = val == null ? '' : String(val)
            return str.replace(/\|/g, '\\|').replace(/\n/g, ' ')
          })
          .join(' | ')} |`
    )
    .join('\n')
  return `${header}\n${separator}\n${body}`
}

/** Writes a string plain only when no YAML parser could read it as anything else; JSON quoting is valid YAML. */
function yamlString(value: string): string {
  const plain = /^[A-Za-z_][\w ./()-]*$/.test(value) && !value.endsWith(' ')
  const reserved = /^(true|false|null|yes|no|on|off|y|n)$/i.test(value)
  return plain && !reserved ? value : JSON.stringify(value)
}

/**
 * Converts any JavaScript value to a YAML string, recursively handling objects, arrays, and primitives.
 * @param {any} data - The value to convert.
 * @param {number} [indent=0] - The current indentation level.
 * @returns {string} A YAML-formatted string.
 */
export function toYaml(data: any, indent = 0): string {
  const pad = '  '.repeat(indent)
  if (data == null) return `${pad}null`
  if (typeof data === 'boolean') return `${pad}${data}`
  if (typeof data === 'number') return `${pad}${data}`
  if (typeof data === 'string') return `${pad}${yamlString(data)}`
  if (Array.isArray(data)) {
    if (data.length === 0) return `${pad}[]`
    return data
      .map((item) => {
        if (typeof item === 'object' && item !== null) {
          const inner = toYaml(item, indent + 1).trimStart()
          return `${pad}- ${inner}`
        }
        return `${pad}- ${typeof item === 'string' ? toYaml(item, 0).trim() : item}`
      })
      .join('\n')
  }
  if (typeof data === 'object') {
    const entries = Object.entries(data)
    if (entries.length === 0) return `${pad}{}`
    return entries
      .map(([key, value]) => {
        if (typeof value === 'object' && value !== null) {
          return `${pad}${yamlString(key)}:\n${toYaml(value, indent + 1)}`
        }
        return `${pad}${yamlString(key)}: ${toYaml(value, 0).trim()}`
      })
      .join('\n')
  }
  return `${pad}${String(data)}`
}

/**
 * Wraps the JSON response in a TypeScript `as const` export statement.
 * @param {any} data - The parsed data to export.
 * @returns {string} A TypeScript source string with the data as a const export.
 */
export function toTypeScript(data: any): string {
  const json = JSON.stringify(data, null, 2)
  return `export const queryResult = ${json} as const;\n`
}

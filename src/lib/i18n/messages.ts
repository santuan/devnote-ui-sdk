export type I18nParams = Record<string, string | number>

/**
 * A catalog entry is a string with `{name}` placeholders or a function for
 * messages whose grammar depends on parameters (plurals, quoted names, ages).
 */
export type Message = string | ((params: I18nParams) => string)

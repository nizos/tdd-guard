import { ValidationResult } from '../contracts/types/ValidationResult'
import { block } from '../contracts/validationResults'
import { Context } from '../contracts/types/Context'
import { ModelClient } from '../contracts/types/ModelClient'
import { ClaudeCli } from './models/ClaudeCli'
import { generateDynamicContext } from './context/context'

interface ModelResponseJson {
  decision: string | null
  reason?: string
}

export async function validator(
  context: Context,
  modelClient: ModelClient = new ClaudeCli()
): Promise<ValidationResult> {
  try {
    const prompt = generateDynamicContext(context)
    const response = await modelClient.ask(prompt)
    if (!response) {
      return block('No response from model, try again')
    }
    return parseModelResponse(response)
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error'
    return block(`Error during validation: ${errorMessage}`)
  }
}

function parseModelResponse(response: string): ValidationResult {
  const jsonString = extractJsonString(response)
  let parsed: ModelResponseJson
  try {
    parsed = JSON.parse(jsonString)
  } catch {
    throw new Error(`The model did not return valid JSON: ${response}`)
  }
  return normalizeValidationResult(parsed)
}

function extractJsonString(response: string): string {
  const jsonFromCodeBlock = extractFromJsonCodeBlock(response)
  if (jsonFromCodeBlock) {
    return jsonFromCodeBlock
  }

  const jsonFromGenericBlock = extractFromGenericCodeBlock(response)
  if (jsonFromGenericBlock) {
    return jsonFromGenericBlock
  }

  // Try to extract plain JSON from text
  const plainJson = extractPlainJson(response)
  if (plainJson) {
    return plainJson
  }

  return response
}

// Total parse attempts on later fences per response; once spent, behave as if
// the first closing fence always ends a block.
const MAX_LATER_FENCE_ATTEMPTS = 20

function extractFromJsonCodeBlock(response: string): string | null {
  // Find all json code blocks
  const startPattern = '```json'
  const endPattern = '```'
  let lastBlock: string | null = null
  let attemptsLeft = MAX_LATER_FENCE_ATTEMPTS

  let blockStart = response.indexOf(startPattern)

  while (blockStart !== -1) {
    const contentStart = blockStart + startPattern.length
    const firstEnd = response.indexOf(endPattern, contentStart)
    if (firstEnd === -1) break

    // The reason may quote its own fenced code, so look past the first
    // closing fence for one that makes the block valid JSON. Without one,
    // keep the content up to the first fence.
    let blockEnd = firstEnd
    let content = response.substring(contentStart, blockEnd).trim()
    if (!isValidJson(content)) {
      for (
        let end = response.indexOf(endPattern, firstEnd + endPattern.length);
        end !== -1 && attemptsLeft > 0;
        end = response.indexOf(endPattern, end + endPattern.length)
      ) {
        if (!endsWithBrace(response, contentStart, end)) continue
        attemptsLeft--
        const candidate = response.substring(contentStart, end).trim()
        if (isValidJson(candidate)) {
          blockEnd = end
          content = candidate
          break
        }
      }
    }

    lastBlock = content
    blockStart = response.indexOf(startPattern, blockEnd + endPattern.length)
  }

  return lastBlock
}

// Later fences are only tried for object verdicts, on purpose.
function endsWithBrace(text: string, from: number, to: number): boolean {
  let index = to - 1
  while (index >= from && /\s/.test(text[index])) {
    index--
  }
  return index >= from && text[index] === '}'
}

function extractPlainJson(response: string): string | null {
  // Find the JSON object carrying the decision; the reason is optional.
  const pattern = /\{[^{}]*"decision"[^{}]*}/g
  const matches = response.match(pattern)

  if (!matches) return null

  // Return the last match (most likely the final decision)
  const lastMatch = matches[matches.length - 1]

  // Validate it's proper JSON
  if (isValidJson(lastMatch)) {
    return lastMatch
  }

  return null
}

function extractFromGenericCodeBlock(response: string): string | null {
  const codeBlock = findCodeBlock(response)
  if (!codeBlock) return null

  const content = codeBlock.trim()
  return isValidJson(content) ? content : null
}

function findCodeBlock(response: string): string | null {
  const startPattern = '```'
  const blockStart = response.indexOf(startPattern)
  if (blockStart === -1) return null

  const contentStart = skipWhitespace(
    response,
    blockStart + startPattern.length
  )
  const blockEnd = response.indexOf(startPattern, contentStart)
  if (blockEnd === -1) return null

  return response.substring(contentStart, blockEnd)
}

function skipWhitespace(text: string, startIndex: number): number {
  let index = startIndex
  while (index < text.length && /\s/.test(text[index])) {
    index++
  }
  return index
}

function isValidJson(str: string): boolean {
  try {
    JSON.parse(str)
    return true
  } catch {
    return false
  }
}

function normalizeValidationResult(
  parsed: ModelResponseJson
): ValidationResult {
  if (parsed.decision === 'block') {
    return block(parsed.reason ?? '')
  }
  if (parsed.decision === null) {
    return { decision: undefined, reason: parsed.reason ?? '' }
  }
  throw new Error(
    `The model response did not include a valid decision: ${JSON.stringify(parsed)}`
  )
}

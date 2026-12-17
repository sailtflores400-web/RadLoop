import { readFileSync } from 'node:fs'
import { Ajv2020, type AnySchema, type ValidateFunction } from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { parse } from 'yaml'
import { api, type Operation } from '../../src/contracts/api'

type Media = { schema: AnySchema }
type Body = { content: Record<string, Media> }
interface Endpoint {
  operationId: string
  parameters: { name: string; in: 'query' | 'header' | 'path'; schema: AnySchema; required: boolean }[]
  requestBody?: Body
  responses: Record<string, Body | { $ref: string }>
}
interface Document {
  paths: Record<string, Record<string, Endpoint>>
  components: { schemas: Record<string, AnySchema>; responses: Record<string, Body> }
}
// Deliberately read the distributed YAML, independently of the Zod runtime codecs.
const spec: Document = parse(readFileSync('contracts/openapi.yaml', 'utf8'))
const validator = new Ajv2020({ strict: false, allErrors: true, inlineRefs: false })
addFormats(validator)
const compiled = new Map<AnySchema, ValidateFunction>()
function verify(schema: AnySchema, data: unknown, where: string) {
  let check = compiled.get(schema)
  if (!check) {
    check = validator.compile({ components: spec.components, allOf: [schema] })
    compiled.set(schema, check)
  }
  if (!check(data))
    throw new Error(where + ' · ' + validator.errorsText(check.errors, { separator: ' / ' }))
}
export function validateExchange(
  op: Operation,
  input: unknown,
  id: string,
  key: string,
  status: number,
  output: unknown,
) {
  const route = api[op]
  const endpoint = spec.paths[route.path]?.[route.method.toLowerCase()]
  if (endpoint?.operationId !== op) throw new Error(op + ' 在 OpenAPI 中缺少对应路径或方法')
  const response = endpoint.responses[status]
  if (!response) throw new Error(op + ' 未声明响应 ' + status)
  const object = '$ref' in response ? spec.components.responses[response.$ref.split('/').at(-1)!] : response
  verify(object.content['application/json'].schema, output, op + ' response ' + status)
  if (status !== 200) return
  for (const param of endpoint.parameters) {
    const value =
      param.in === 'header'
        ? key
        : param.in === 'path'
          ? id
          : (input as Record<string, unknown>)[param.name]
    if (param.required || value !== undefined) verify(param.schema, value, op + ' ' + param.name)
  }
  if (endpoint.requestBody) {
    const multipart = op === 'upload'
    const content = endpoint.requestBody.content[multipart ? 'multipart/form-data' : 'application/json']
    verify(
      content.schema,
      multipart ? { file: (input as { file: File }).file.name } : JSON.parse(JSON.stringify(input)),
      op + ' request',
    )
  }
}

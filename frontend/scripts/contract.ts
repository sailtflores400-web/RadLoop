import { z } from 'zod'
import { stringify } from 'yaml'
import { api as shared } from '../src/contracts/api'
import { httpApi as api, type HttpOperation as Operation } from '../src/contracts/phase2'
import { conditions, permissionsByRole, patientCommands } from '../src/contracts/rules'
import { ceilings, dependencies } from '../src/contracts/access'
import { roles } from '../src/contracts/base'
import { errorSchema, id } from '../src/contracts/base'
import * as base from '../src/contracts/base'
import * as access from '../src/contracts/access'
import * as clinical from '../src/contracts/clinical'
import * as audit from '../src/contracts/audit'
import * as operations from '../src/contracts/operations'

const errors = {
  401: '身份凭证无效或会话过期',
  403: '未获授权或超出数据范围',
  404: '记录不存在',
  409: '状态、版本或幂等冲突',
  422: '参数或关联记录不合法',
  429: '操作频率受限',
  500: '服务异常',
  503: '数据库或服务未就绪',
}
const upper = (k: string) => k[0].toUpperCase() + k.slice(1)
export function contract() {
  const registry = z.registry<{ id: string }>()
  const register = (name: string, schema: z.ZodType) => {
    if (!registry.has(schema)) registry.add(schema, { id: upper(name) })
  }
  for (const mod of [base, access, clinical, audit, operations]) {
    for (const [k, s] of Object.entries(mod)) if (s instanceof z.ZodType) register(k, s)
  }
  const paths: Record<string, Record<string, unknown>> = {}
  const schemaRef = (s: z.ZodType) => ({ $ref: '#/components/schemas/' + registry.get(s)!.id })
  for (const [operationId, e] of Object.entries(api)) {
    const isRead = e.method === 'GET'
    const parameters: unknown[] = []
    if (e.path.includes('{id}'))
      parameters.push({ name: 'id', in: 'path', required: true, schema: schemaRef(id) })
    if (isRead && e.input instanceof z.ZodObject) {
      for (const [key, field] of Object.entries(e.input.shape)) {
        const s = z.toJSONSchema(field instanceof z.ZodOptional ? field.unwrap() : (field as z.ZodType))
        delete s.$schema
        parameters.push({
          name: key,
          in: 'query',
          required: false,
          schema: {
            ...s,
            ...(key === 'page' ? { default: 1 } : key === 'pageSize' ? { default: 20 } : {}),
          },
        })
      }
    }
    let requestBody
    if (!isRead) {
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        schema: { type: 'string', minLength: 8, maxLength: 128 },
        description:
          '同一操作重试保持不变。业务命令重放先重新授权，同键不同载荷拒绝。会话与一次性凭据按当前认证状态重新验证。',
      })
      register(operationId + 'Request', e.input)
      requestBody = {
        required: true,
        content: {
          [operationId === 'upload' ? 'multipart/form-data' : 'application/json']: {
            schema: schemaRef(e.input),
          },
        },
      }
    }
    register(operationId + 'Data', e.output)
    const responses = Object.fromEntries(
      Object.keys(errors).map((code) => [code, { $ref: '#/components/responses/Error' + code }]),
    )
    paths[e.path] ??= {}
    const permission = e.access
    const implicitRoles =
      permission === 'public'
        ? undefined
        : permission === 'session'
          ? roles
          : roles.filter((r) => ceilings[r].includes(permission))
    paths[e.path][e.method.toLowerCase()] = {
      operationId,
      summary: e.summary,
      tags: [e.path.split('/')[1]],
      security: e.access === 'public' ? [] : [{ BearerAuth: [] }],
      'x-permission': e.access,
      'x-roles': e.roles ?? implicitRoles,
      'x-patient-required-permissions': patientCommands[operationId as Operation],
      'x-additional-any-of-by-role': permissionsByRole[operationId as Operation],
      description: conditions[operationId as Operation],
      'x-http-only': !(operationId in shared) || undefined,
      'x-mock-only': ['demo', 'samples', 'reset'].includes(operationId) || undefined,
      parameters,
      requestBody,
      responses: {
        200: {
          description: '成功',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['data', 'requestId'],
                properties: { data: schemaRef(e.output), requestId: { type: 'string' } },
              },
            },
          },
        },
        ...responses,
      },
    }
  }
  const schemas = z.toJSONSchema(registry, {
    uri: (id) => '#/components/schemas/' + id,
    override({ zodSchema, jsonSchema }) {
      if (zodSchema instanceof z.ZodFile) {
        jsonSchema.type = 'string'
        jsonSchema.format = 'binary'
      }
    },
  }).schemas
  for (const s of Object.values(schemas)) {
    delete s.$schema
    delete s.$id
  }
  return {
    openapi: '3.1.0',
    'x-permission-dependencies': dependencies,
    'x-role-ceilings': ceilings,
    'x-staff-requirements': access.staffRequirements,
    info: {
      title: 'RadLoop 影迹 · 业务 API',
      version: '1.1.0',
      description:
        'ID 是不透明字符串。时间戳包含时区，计划按月、单日或起止日表达。空值使用 null。分页从 1 开始，默认 20 条。keyword 模糊查询，status、kind 与关联编号精确匹配，日期区间包含边界。权限由服务端结合身份、授权与责任范围复核。',
    },
    servers: [{ url: '/api/v1' }],
    paths,
    components: {
      securitySchemes: { BearerAuth: { type: 'http', scheme: 'bearer' } },
      schemas,
      responses: Object.fromEntries(
        Object.entries(errors).map(([code, description]) => [
          'Error' + code,
          { description, content: { 'application/json': { schema: schemaRef(errorSchema) } } },
        ]),
      ),
    },
  }
}
export const yamlContract = () => stringify(JSON.parse(JSON.stringify(contract())), { lineWidth: 115 })

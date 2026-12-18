import { writeFile } from 'node:fs/promises'
import SwaggerParser from '@apidevtools/swagger-parser'
import { yamlContract } from './contract'
import { httpApi as api } from '../src/contracts/phase2'
await writeFile('contracts/openapi.yaml', yamlContract())
await SwaggerParser.validate('contracts/openapi.yaml')
console.log('OpenAPI validated ·', Object.keys(api).length, 'operations')

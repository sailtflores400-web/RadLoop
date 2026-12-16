import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
const target='http://127.0.0.1:'+(process.env.API_PORT || '18080')
const web={host:'127.0.0.1',port:Number(process.env.WEB_PORT||15173),strictPort:true,proxy:{'/api':{target},'^/health/ready$':{target}}}
export default defineConfig({
 plugins:[react()],
 resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}},
 server:web,preview:web
})

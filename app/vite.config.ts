import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { qaPreviewOrigin, qaPreviewPlugin, qaDefines } from '../shared/qa-preview-build'

export default defineConfig(({ mode }) => {
    const qa = qaPreviewOrigin(mode, process.env.KAWVO_QA_ORIGIN)
    return {
    plugins: [...(qa ? [qaPreviewPlugin()] : []), react()],
    base: qa ? '/__qa/app/' : '/',
    ...(qa ? { define: qaDefines(qa) } : {}),
    server: {
        proxy: {
            '/api': {
                target: qa || 'https://intaprd.com',
                changeOrigin: true,
            }
        }
    }
    }
})

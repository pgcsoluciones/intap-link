import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { qaPreviewOrigin, qaPreviewPlugin, qaDefines } from '../shared/qa-preview-build'

export default defineConfig(({ mode }) => {
    const qa = qaPreviewOrigin(mode, process.env.KAWVO_QA_ORIGIN)
    const env = loadEnv(mode, process.cwd(), '')
    const apiUrl = (qa || env.VITE_API_URL || 'https://api.intaprd.com').replace(/\/$/, '')
    const appUrl = (qa || env.VITE_APP_URL || 'https://app.intaprd.com').replace(/\/$/, '')

    return {
    plugins: [
        ...(qa ? [qaPreviewPlugin()] : []),
        react(),
        {
            name: 'intap-pages-redirects-by-mode',
            generateBundle() {
                this.emitFile({
                    type: 'asset',
                    fileName: '_redirects',
                    source: `/admin ${appUrl}/admin/login 302\n/admin/* ${appUrl}/admin/:splat 302\n`,
                })
            },
        },
    ],
    base: qa ? '/__qa/web/' : '/',
    ...(qa ? { define: qaDefines(qa) } : {}),
    server: {
        proxy: {
            '/api': {
                target: apiUrl,
                changeOrigin: true,
            }
        }
    }
    }
})

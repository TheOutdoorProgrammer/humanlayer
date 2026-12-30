import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build } from 'vite'

const root = import.meta.dirname
await build({
	root,
	configFile: false,
	envFile: false,
	plugins: [react(), tailwind()],
	resolve: {
		dedupe: ['react', 'react-dom'],
		alias: {
			'@': `${root}/src`,
			'react-scan': `${root}/src/lib/react-scan-disabled.ts`,
			'@workos-inc/authkit-react': `${root}/single-user-session.mjs`,
		},
	},
	define: {
		'import.meta.env.VITE_SINGLE_USER': 'true',
		'import.meta.env.VITE_PUBLIC_SYNC_ORIGIN': 'window.location.origin',
		'import.meta.env.VITE_PUBLIC_RIPTIDE_API_ORIGIN': 'window.location.origin',
		'import.meta.env.VITE_PUBLIC_CLOUD_ORIGIN': 'window.location.origin',
		'import.meta.env.VITE_PUBLIC_BUILD_TYPE': '"local"',
		'import.meta.env.VITE_PUBLIC_BILLING_ENFORCEMENT_ENABLED': '"false"',
	},
	build: { target: 'esnext', reportCompressedSize: false },
	worker: { format: 'es' },
})

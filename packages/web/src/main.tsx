import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App.tsx'
import { I18nProvider } from './i18n/I18nProvider.tsx'

const container = document.getElementById('root')
if (!container) {
	throw new Error('Root mount element #root not found')
}

createRoot(container).render(
	<StrictMode>
		<I18nProvider>
			<App />
		</I18nProvider>
	</StrictMode>,
)

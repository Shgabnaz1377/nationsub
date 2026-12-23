import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

createApp(App).mount('#app')

// the page keeps working offline after the first visit (public/sw.js); not in development, where files change
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js?v=${__APP_VERSION__}`, { scope: import.meta.env.BASE_URL }).catch(() => undefined)
  })
}

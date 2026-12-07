/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_MOCK_WORKER?: string
}
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const c: DefineComponent<object, object, unknown>
  export default c
}
declare module '*?url' {
  const url: string
  export default url
}

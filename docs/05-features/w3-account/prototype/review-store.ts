import { create } from 'zustand'

export const useAppStore = create(() => ({ settingsSearchInputQuery: '', settingsSearchQuery: '' }))

export const appStoreActions = {
  setSettingsSearchQuery(query: string) {
    useAppStore.setState({ settingsSearchInputQuery: query, settingsSearchQuery: query })
  }
}

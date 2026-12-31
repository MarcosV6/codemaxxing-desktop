export const PUBLIC_PLUGIN_CATALOG = [
  { id: 'wikipedia', name: 'Wikipedia', summary: 'Explore public encyclopedia articles and source links.', service: 'Wikimedia', tool: 'plugin_wikipedia_search' },
  { id: 'github', name: 'GitHub Public', summary: 'Read public project metadata, documentation and README files.', service: 'GitHub', tool: 'plugin_github_repo' },
  { id: 'weather', name: 'US Weather', summary: 'Get official National Weather Service forecasts for US locations.', service: 'National Weather Service', tool: 'plugin_us_weather' },
] as const
export type PublicPluginId = typeof PUBLIC_PLUGIN_CATALOG[number]['id']
export type PublicPluginRecord = typeof PUBLIC_PLUGIN_CATALOG[number] & { enabled: boolean }

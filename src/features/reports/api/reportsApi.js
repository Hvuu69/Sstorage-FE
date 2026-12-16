import { aiForecastApi } from '../../ai-forecast/api/aiForecastApi.js'

export const reportsApi = {
  getInventoryReport: (query = {}, options = {}) =>
    aiForecastApi.inventoryReport(query, options),
}

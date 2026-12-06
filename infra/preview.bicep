@description('Globally unique name for the temporary preview web app.')
param appName string

@description('Name of the dedicated free-tier plan.')
param planName string = '${appName}-plan'

param location string = resourceGroup().location

var previewTags = {
  project: 'watchbuddy'
  purpose: 'temporary-educational-preview'
}

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: planName
  location: location
  tags: previewTags
  kind: 'linux'
  sku: {
    name: 'F1'
    tier: 'Free'
    capacity: 1
  }
  properties: {
    reserved: true
  }
}

resource app 'Microsoft.Web/sites@2023-12-01' = {
  name: appName
  location: location
  tags: previewTags
  kind: 'app,linux'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'NODE|22-lts'
      appCommandLine: 'node dist-server/server/index.js'
      alwaysOn: false
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      appSettings: [
        {
          name: 'NODE_ENV'
          value: 'production'
        }
        {
          name: 'WATCHBUDDY_PREVIEW'
          value: '1'
        }
      ]
    }
  }
}

output previewUrl string = 'https://${app.properties.defaultHostName}'

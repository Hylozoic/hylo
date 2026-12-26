import React from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import ApiKeysTab from './ApiKeysTab'
import DocsTab from './DocsTab'
import OAuthAppsTab from './OAuthAppsTab'

/**
 * Developer portal. The menu lives in ContextMenu via getStaticMenuViews.
 */
export default function DeveloperPortal () {
  return (
    <div className='bg-midground flex flex-col flex-1 min-h-0 h-full overflow-y-auto'>
      <div className='w-full mx-auto px-4 py-6 sm:px-8 max-w-3xl'>
        <Routes>
          <Route path='keys' element={<ApiKeysTab />} />
          <Route path='apps' element={<OAuthAppsTab />} />
          <Route path='docs' element={<DocsTab />} />
          <Route path='' element={<Navigate to='keys' replace />} />
        </Routes>
      </div>
    </div>
  )
}

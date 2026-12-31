import React from 'react'
import ReactDOM from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import './index.css'
import BasraGame from './BasraGame'
import { isNative } from './native'

// Counts visits to the website only, never in the apps. Whatever follows the page's path is cut off, so a table code cannot leak.
const pathOnly = (event) => ({ ...event, url: event.url.split(/[?#]/)[0] })

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BasraGame />
    {!isNative && <Analytics beforeSend={pathOnly} />}
  </React.StrictMode>
)

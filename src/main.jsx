import React from 'react'
import ReactDOM from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import './index.css'
import BasraGame from './BasraGame'
import { isNative } from './native'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BasraGame />
    {!isNative && <Analytics />}
  </React.StrictMode>
)

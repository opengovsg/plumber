import * as React from 'react'
import ReactDOM from 'react-dom'

interface PortalProps {
  children: React.ReactElement
}

const Portal = ({ children }: PortalProps) =>
  typeof document === 'object'
    ? ReactDOM.createPortal(children, document.body)
    : null

export default Portal

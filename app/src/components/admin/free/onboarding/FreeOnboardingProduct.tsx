import { Navigate } from 'react-router-dom'
// Kept as a safe compatibility entry, not a manual purchase-code form.
export default function FreeOnboardingProduct(){
  return <Navigate to="/admin/artifacts/activate" replace/>
}

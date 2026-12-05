import { Navigate, useParams } from 'react-router-dom';

/* Old link: the full per-member activity now lives on the user page. */
export function EmployeeDetailsPage() {
  const { id = '' } = useParams();
  return <Navigate to={`/users/live/${id}`} replace />;
}

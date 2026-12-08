import { PeopleDirectory } from './PeopleDirectory';
export default function EmployeesPage() {
  return <PeopleDirectory scope="admin" title="Employees" subtitle="Everyone in your organization — employees and the team members who report to them." detailBase="/employees" />;
}

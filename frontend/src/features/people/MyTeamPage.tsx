import { PeopleDirectory } from './PeopleDirectory';
export default function MyTeamPage() {
  return <PeopleDirectory scope="employee" title="My Team" subtitle="Interns and team members who report to you. Only you and the administrator can see this team." detailBase="/team" />;
}

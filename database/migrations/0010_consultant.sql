-- New employment type: Consultant. Interns and consultants can later be converted to employees
-- (POST /users/:id/convert), which is recorded in the audit log.
alter type employment_type add value if not exists 'CONSULTANT';

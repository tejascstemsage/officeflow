import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { ah } from '../../utils/async.js';

export const meRouter = Router();

meRouter.get(
  '/',
  authenticate,
  ah(async (req, res) => {
    const { rows } = await pool.query(
      `select u.id, u.email, u.role, u.status, u.manager_id, u.last_login_at, u.created_at,
              p.employee_code, p.full_name, p.designation, p.whatsapp_number, p.phone,
              p.employment_type, p.joining_date, p.avatar_path is not null as has_avatar,
              m.full_name as manager_name,
              o.id as organization_id, o.name as organization_name, o.logo_url as organization_logo,
              (select count(*) from users s where s.manager_id = u.id and s.deleted_at is null and s.status <> 'DEACTIVATED') as team_size
         from users u
         join organizations o on o.id = u.organization_id
         left join employee_profiles p on p.user_id = u.id
         left join employee_profiles m on m.user_id = u.manager_id
        where u.id = $1`,
      [req.user!.id],
    );
    res.json({ data: rows[0] });
  }),
);

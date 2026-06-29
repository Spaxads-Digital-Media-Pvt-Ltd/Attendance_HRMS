// Creates (or updates) an admin employee so you can log into the admin panel.
//
// Usage:
//   node src/scripts/seedAdmin.js "Admin Name" admin@example.com ADM001 yourpassword
//
import bcrypt from 'bcryptjs';
import { supabase } from '../lib/supabase.js';

async function main() {
  const [name, email, empId, password] = process.argv.slice(2);
  if (!name || !email || !empId || !password) {
    console.error(
      'Usage: node src/scripts/seedAdmin.js "<name>" <email> <emp_id> <password>'
    );
    process.exit(1);
  }

  const password_hash = await bcrypt.hash(password, 10);

  const { data, error } = await supabase
    .from('employees')
    .upsert(
      {
        name,
        email: email.toLowerCase().trim(),
        emp_id: empId,
        password_hash,
        role: 'admin',
        must_change_password: false,
      },
      { onConflict: 'email' }
    )
    .select('id, name, email, emp_id, role')
    .single();

  if (error) {
    console.error('Failed to seed admin:', error.message);
    process.exit(1);
  }

  console.log('Admin ready:', data);
  process.exit(0);
}

main();

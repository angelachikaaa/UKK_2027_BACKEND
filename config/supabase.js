const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
  },
});

const SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || 'events';

module.exports = { supabase, SUPABASE_BUCKET };

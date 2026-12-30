# PROPZIO v1 chalu karne ke steps

1. supabase.com par account banakar naya project banayein.
2. SQL Editor mein `schema.sql` ka poora text paste karke Run karein (sirf ek baar).
3. Project Settings se Project URL aur anon (publishable) key copy karke `config.js` mein daalein.
   service_role / secret key kabhi mat daalein.
4. netlify.com par poora folder drag and drop karein.
5. Supabase > Authentication > URL Configuration mein Site URL apna Netlify link rakhein.
6. App mein apna account banayein, phir SQL Editor mein yeh chalayein (email badal kar):

       update public.profiles set role = 'super_admin'
       where id = (select id from auth.users where email = 'aap@example.com');

7. App reload karein. Admin tab dikhega.

## Pehli baar test
Ek property post karein, Admin tab se approve karein, phir logout karke Search mein dekhein.

## Abhi nahi hai
Phone OTP, password reset, listing edit, Android app, payments, Reels, map, AI, CRM connection.

## Launch se pehle
- Privacy Policy aur Terms page jodein.
- RERA aur data protection ke niyam kisi professional se check karayein.
- Email confirmation on rakhein aur apni email (SMTP) service lagayein.

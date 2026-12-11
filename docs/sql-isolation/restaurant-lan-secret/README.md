# عزل تغييرات SQL — مفاتيح شبكة المطعم المحلية (`restaurant_lan_keys`)

- **المرجع (`main`):** `014a481d4f52b5413b8cb66af546af25fb1cb6a9`
- **الحالة:** معزول للمراجعة فقط — **لم يُطبَّق على الإنتاج** ولا يحتوي على أي أسرار أو بيانات إنتاج.
- **نطاق العزل:** خارج ملفات APK (`docs/sql-isolation/restaurant-lan-secret/` و`supabase/migrations/` و`supabase/live-snapshots/`).

## مقارنة القديم والجديد
1. **القديم (`SNAPSHOT_BEFORE_20261212000000.sql`):**
   - لم يكن هناك جدول `public.restaurant_lan_keys` ولا دوال `get_or_create_restaurant_lan_secret` / `rotate_restaurant_lan_secret` في `main`.
2. **المسودة الأولية في EGM ZIP:**
   - احتوت على `ON DELETE CASCADE` في `user_id REFERENCES auth.users(id)` و`DROP POLICY IF EXISTS` في الهجرة، وعلى `DROP FUNCTION` و`DROP TABLE` في التراجع.
3. **الجديد المُعدّل هنا (`supabase/migrations/20261212000000_restaurant_lan_secret.sql`):**
   - استبدال `ON DELETE CASCADE` بـ `ON DELETE RESTRICT` لحماية مفاتيح الشبكة من الحذف المتسلسل.
   - إزالة `DROP POLICY IF EXISTS` واستخدام فحص `pg_policies` غير الهدّام.
   - الحفاظ على سياسة موافقة المالك والقبض من الجهاز الرئيسي.
4. **التراجع غير الهدّام (`supabase/live-snapshots/ROLLBACK_20261212000000_restaurant_lan_secret.sql`):**
   - **بلا `DROP` وبلا حذف متسلسل:** يسحب صلاحيات `EXECUTE` و`SELECT` ويعطّل السياسة عبر `ALTER POLICY ... USING (false)` مع بقاء جدول `public.restaurant_lan_keys` وجميع صفوفه قابلة للاسترداد بالكامل.

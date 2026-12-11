# تقرير التدقيق والصيانة — نموذج الفيل والسمكة الذهبية (EGM)
**المشروع:** Flow POS Pro (`posflowapp-main`)  
**الإصدار:** `1.5.318` ← **`1.5.319`**  
**نطاق الفحص:** دمج الطاولات والتوصيل داخل نقطة البيع + الربط التلقائي بدون إنترنت (Wi-Fi LAN Zero-Config)  
**الأداة المثبتة على الخادم السحابي:** `google/elephant-goldfish-model` (4 وكلاء Goldfish بالتوازي + جولة إصلاح Elephant كاملة)

---

## ملخص تنفيذي
تم إطلاق 4 وكلاء تدقيق متخصصين (Goldfish Agents) من نموذج **Elephant-Goldfish-Model** بشكل متوازٍ على كامل الشيفرة المعدّلة، ثم قام **الفيل (The Elephant)** بفرز النتائج وإصلاح جميع المشاكل الحرجة والمتوسطة والهيكلية مباشرة داخل المشروع.

| الوكيل (Goldfish Agent) | التخصص | أبرز المشاكل المكتشفة والمُصلحة |
| :--- | :--- | :--- |
| **1. `codebase_details`** | فحص TypeScript، الأنواع، الاستيرادات، حالات React، والاختبارات | إصلاح خطأ `WaiterTips` (`TS2339`)، تفاعلية `storeType` و`LAN_CHANGED`، توافق `isOwner`، وتحديث اختبارات الشبكة المحلية |
| **2. `design_critic`** | أمن الشبكة المحلية، Android Java، تزامن الخيوط، SQL، وثوابت المحاسبة | توقيع ردود UDP بـ `HMAC-SHA256` + ربط شهادة TLS لمنع MitM، فك اختناق AB-BA Deadlock في Java، إضافة `MulticastLock` و`FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE`، تشديد هجرة SQL + ملف Rollback |
| **3. `implementation_readiness`** | الطباعة الحرارية، تجربة الموبايل، العملات، وأسعار الجملة والأسعار اليدوية | دعم طابعات البلوتوث الحرارية ESC/POS في `restaurant-ticket-print.ts`، فحص نجاح الطباعة قبل مسح التذكرة، تفكيك وحدات الجملة للقطع في التوصيل، العرض بالعملة النشطة، إصلاح تكدس شريط الموبايل |
| **4. `zoom_out` + `structural`** | التماسك الهيكلي، الملفات اليتيمة، والإقلاع البارد بدون إنترنت | حذف الصفحة اليتيمة `RestaurantTables.tsx`، إنقاذ الإقلاع البارد بدون إنترنت للمالك والكاشير، منع إعادة إحياء الطلبات المغلقة في الدمج، وفك حجز الطلب تلقائياً عند تفريغ/إغلاق السلة |

---

## تفاصيل الإصلاحات المُنفّذة حسب الطبقة

### 1. قاعدة البيانات والأمان (`supabase/`)
- **`supabase/migrations/20261212000000_restaurant_lan_secret.sql`**:
  - تفعيل `pgcrypto` داخل مخطط `extensions` واستخدام `extensions.gen_random_bytes(32)`.
  - ربط `owner_id` بـ `REFERENCES auth.users(id) ON DELETE CASCADE` وسحب صلاحيات `PUBLIC` و`anon`.
  - إضافة دالة `public.rotate_restaurant_lan_secret()` لتدوير سر الشبكة المحلية عند الحاجة من قِبل المالك فقط.
- **`supabase/live-snapshots/ROLLBACK_20261212000000_restaurant_lan_secret.sql`**:
  - إنشاء ملف تراجع (Rollback) مطابق للهجرة الجديدة.

### 2. تطبيق أندرويد الأصلي (`android/`)
- **`AndroidManifest.xml`**: إضافة أذونات `ACCESS_WIFI_STATE` و`CHANGE_WIFI_MULTICAST_STATE`.
- **`RestaurantLanService.java` و`RestaurantLanPlugin.java`**:
  - توقيع ردود الاكتشاف التلقائي عبر UDP باستخدام `HMAC-SHA256(lanSecret, nonce)` لمنع هجمات الانتحال (LAN MitM / TOFU poisoning).
  - ربط بصمة شهادة TLS (`pin`) داخل توقيع `auto_pair`.
  - فرض `orderType === "table"` على طلبات `order_open` القادمة من الكاشير عبر LAN.
  - حل خطر الجمود المتبادل (AB-BA Deadlock) بإزالة `synchronized` عن `exchange()` وفصل `inviteLock`.
  - نقل إنشاء `SSLServerSocket` إلى خيط خلفي مع `setReuseAddress(true)` وتأمين `MulticastLock` و`FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE` (Android 14+ / API 34+).
  - تقليص حجم `receipts` المرسلة للكاشيرات (آخر 200 تسلسل + العملية الحالية) لتفادي تجاوز حد 2 MB.
  - فصل مجمّعات الخيوط (`io` و`net`) وتنظيفها في `handleOnDestroy()`.

### 3. محرك الشبكة المحلية والطباعة والسحابة (`src/lib/`)
- **`restaurant-lan-protocol.ts`**: الحفاظ على الأسعار اليدوية وأسعار الجملة عند المالك (`waiter === null`)، وإزالة الطلب من `lockedOrders` تلقائياً عند الدفع أو الإلغاء.
- **`restaurant-ticket-print.ts`**: ربط الطباعة المباشرة بطابعة البلوتوث الحرارية ESC/POS (`posflow-printer` + `receipt-escpos`) على أندرويد، مع حماية HTML عبر `escapeHtml` وخط `Cairo` كبديل على الويب/المتصفح.
- **`restaurant-cloud.ts`**: دمج العمليات المعلّقة (`pendingRestaurantOps`) دائماً فوق حالة LAN، ودمج طلبات التوصيل السحابية للكاشير المتصل مع طاولات LAN.
- **`restaurant-lan.ts`**:
  - إصلاح `refreshLanHostMenu()` لتحديث القائمة فقط دون مسح أصناف الطلبات المفتوحة.
  - إعادة كتابة `mergeServerStateIntoLanHost()` باستخدام `withPendingOps` لمنع إعادة إحياء الطلبات المدفوعة/الملغاة.
  - تمكين الإقلاع البارد بدون إنترنت للمالك والكاشير مع حفظ `ownerId` و`epoch` محلياً وإعادة محاولة جلب السر عند عودة الإنترنت.
  - مسح الأصناف المطبوعة فقط عند موافقة المالك، وتنقية طابور الطلبات الواردة عند إلغاء صنف/طلب أو نقله، وترتيب صندوق البريد زمنياً (`order_open` أولاً).
  - اشتراط 3 إخفاقات متتالية قبل إسقاط اتصال الكاشير، وإعادة حماية `stopLan()` عند وجود طلبات مفتوحة أو عمليات غير مرسلة.

### 4. واجهات نقطة البيع والطاولات والتوصيل (`src/components/` و`src/pages/`)
- **`RestaurantTablesPanel.tsx`**:
  - إصلاح خطأ النوع `WaiterTips` (`r.waiter`, `r.count`, `r.amountUsd`).
  - التحقق من نجاح الطباعة (`const printed = await ...`) قبل اعتماد التذكرة وإزالتها من الطابور.
  - استخدام `isOwner` الصريح من `useUserRole()`، وعرض الأسعار بالعملة النشطة للمتجر (`fromUsd` + `formatCurrency`).
  - إضافة زر **«فك الحجز»** للمالك على الطلبات المقفلة، ومنع تكرار أسماء الطاولات، وإضافة نافذة تأكيد قبل أرشفة الطاولة، والتراجع عن الطلب الفارغ إذا فشلت إضافة أول صنف، وإضافة هامش سفلي آمن للموبايل.
- **`RestaurantDeliveryDrawer.tsx` و`CartPanel.tsx`**:
  - تفكيك وحدات الجملة (`unit === 'bulk'`) إلى كميات وسعر قطعة مكافئ للحفاظ على دقة المخزون والتكلفة (COGS).
  - تفريغ السلة فور نجاح الحفظ (قبل الطباعة) لمنع تكرار الطلب عند تعثر الطابعة.
  - إضافة زر **طباعة** على الطلبات الجارية، ونافذة تحديد السائق عند «خرج مع السائق»، واستبدال `window.confirm` بنافذة `<Dialog>` مخصصة، وفحص البنود الناقصة وقفل LAN قبل القبض.
  - استخدام `storeType` التفاعلي وتغليف ترويسة السلة بـ `flex-wrap` لمنع التداخل على شاشات 360px.
- **`POSHeader.tsx` و`POS.tsx` و`Sidebar.tsx` و`RestaurantLan.tsx`**:
  - إخفاء عنوان نقطة البيع على الشاشات الصغيرة جداً عند تفعيل تبويب `بيع | طاولات` مع رفع ارتفاع الأزرار للمس المريح.
  - فتح السلة تلقائياً على الموبايل عند تحميل طلب للقبض، والتبديل للسلة الحاملة إن كان الطلب محملاً مسبقاً، وتحديث كتالوج المنتجات إذا كان صنف النظام جديداً.
  - فك حجز طلبات المطعم تلقائياً عند تفريغ السلة أو إغلاق سلة معلّقة، وحصر شارة الطلبات الواردة بالمالك فقط.
  - إزالة `requiresRestaurant` غير المستخدم من `Sidebar.tsx`، وحذف `src/pages/RestaurantTables.tsx` اليتيم، وتحديث اختبارات `restaurant-lan-runtime.test.ts`.

---

## الخطوات التالية على جهازك المحلي
1. فك ضغط الملف المرفق واستبدال ملفات المشروع.
2. تطبيق ملف الهجرة `supabase/migrations/20261212000000_restaurant_lan_secret.sql` على قاعدة بيانات Supabase.
3. تشغيل أوامر البناء والمزامنة المعتادة:
   ```powershell
   npm install
   npm run build
   npx cap sync android
   ```
4. بناء نسخة الأندرويد واختبارها يدوياً على جهاز المالك وجهاز الكاشير على نفس شبكة الـ Wi-Fi بدون إنترنت قبل النشر.

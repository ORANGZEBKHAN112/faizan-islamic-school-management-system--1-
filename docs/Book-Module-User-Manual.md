# Book module — istemal ka manual

Yeh manual Faizan Islamic School ERP ke **Bookstore** module ke liye hai. Screen ke upar jo tabs hain, unhi ke naam yahan use hue hain.

Saal bhar ka raasta yeh hai:

Books → Campus demand → Master send → Receiving → Extra → Shuffle → Voucher → Stock

Campus apni demand khud submit karta hai. Master sirf usi quantity tak bhejta hai. Stock course titles se voucher ke baad issue par kat-ta hai. Extra aur locked quantity voucher par nahi ja sakti.

---

## 1. Shuru karne se pehle

1. Campus ka **region** sahi ho: Karachi / Sindh, ya Punjab / KPK / AJK / BLC. Region galat ho to class ki course list galat region se lagti hai.
2. Class ka naam system samajh sake: **Pre-Nursery**, **Nursery**, **KG**, ya **Class 1** se **Class 10**. BLC, Punjab, KPK aur AJK ki list Class 8 tak hai.
3. Session hamesha `YYYY-YYYY` likhein, jaise `2026-2027`.
4. Sidebar se **Bookstore** kholen. Tabs: **Books**, **Demand**, **Receiving**, **Shuffling**, **Vouchers**, **Stock**, **Reports**.

---

## 2. Titles aur prices

**Titles** par Excel ki book list hai: naam aur publisher.

- Session box pehle `2025-2026` hota hai. Yeh **pichle saal ki amount** hai, final price nahi.
- ISBN is file mein nahi thi, is liye ISBN khali reh sakta hai.

### Jab final price aaye

1. **Titles** kholen.
2. Session ko naye saal par kar dein, jaise `2026-2027`.
3. Har book ki nayi price likhein aur **Save** dabayein.
4. `2025-2026` ki purani amount waise hi rehti hai. Naya voucher us session ki price leta hai jo voucher par likhi ho.

Agar price save na ho to session ka format check karein. `2026-2027` sahi hai. `2026/27` galat hai.

---

## 3. Class sets (ek student ka pack)

**Class sets** par client ki course list class ke hisaab se hai.

- **Piece price** ek copy ki last-year amount hai.
- **Copies** batati hai ek student ko kitni copies milengi. Jahan amount piece price se 3 guna hai, copies 3 hain. Misal: 440 × 3 = 1,320.
- Neeche **1 student pack** un sab lines ka total hai.

Campus par set lagane ke liye:

1. Region choose karein (Karachi, Interior Sindh **ya** BLC, Punjab, KPK & AJK).
2. Campus choose karein.
3. Session likhein.
4. **Apply to campus** dabayein.

Yeh har matching class ka pack banata hai, naam `Full course · Class 5` jaisa. Class ka naam match na ho to warning aati hai. Copies update karne ke baad Apply dubara dabayein.

---

## 4. Campus demand

Campus **Demand** tab par apni class ki zaroorat likhta hai.

1. Session, campus, class, aur student count likhein.
2. **Fill from class set**. Har title ki quantity badal sakte hain.
3. **Save draft**, phir **Submit demand**.
4. Submit ke baad campus us line ko edit nahi kar sakta.

Master user sirf submitted demand dekhta hai. **Send to campus** utni quantity tak hai jitni bachi hai. Kam bhej sakta hai. Baqi demand khuli rehti hai. Neeche purchase order ki Excel aur PDF wahi rehti hai.

---

## 5. Campus receiving

**Receiving** par har title ke liye good, damaged, missing, aur comment likhein. Teenon ka jama sent quantity ke barabar ho.

Misal: 100 sent, 80 good, 15 damaged, 5 missing.

Sirf good copies sellable stock mein jati hain. Damaged alag record hota hai. Missing stock nahi banati.

---

## 6. Extra aur shuffling

**Stock** par **Mark extra** se campus copies side par rakhta hai. Yeh voucher mein nahi bikti.

Master **Shuffling** par sirf Extra se bhejta hai. Bhejte hi woh quantity lock ho jati hai. Doosra campus **Receive** par good, damaged, missing, aur comment likhta hai. Cancel, receive se pehle, Extra wapas kar deta hai.

---

## 7. Stock

**Stock** par har title: Sellable, Extra, Locked, Sold, Damaged, Remaining.

Remaining woh sellable quantity hai jo issue ke baad bachi hai. Title par click karke history dekhein.

Campus user sirf apna campus dekhta hai. Master har campus dekhta hai.

---

## 8. Course voucher

**Vouchers** fees ke ledger se alag hain. Payment **Course ledger** par likhti hai, fee voucher par nahi.

Teen tareeqe:

| Button | Kab use karein |
|---|---|
| Bulk admission | Is class ke woh students jin ki admission **Enrolled** hai aur is session ka open voucher nahi |
| Individual student | Ek student, Active ya Pending |
| Existing student | Ek Active student jo pehle se school mein hai |

Do sets:

Class set ki saari titles checked aati hain. Jo book ya register nahi deni, us ka checkbox hata dein. Sab checked hon to full course. Koi hat jaye to sirf bachi hui titles voucher par jati hain.

Agar sellable stock kam ho to voucher banega hi nahi. Extra aur locked quantity is hisaab mein nahi aati.

1. Session, campus, aur class choose karein.
2. Class set choose karein. Saari titles checked aati hain.
3. Jo nahi deni, us ka checkbox hata dein.
4. Bulk na ho to student ka naam ya admission number search karein.
5. **Generate voucher**.

Voucher number `CV-2026-0001` jaisa hota hai. Har voucher par **KuickPay ID** (18 digits) hota hai. Parent bank mein yahi ID deta hai. Bank amount = voucher total + QuickPay setup ki customer charge. Payment course ledger par likhti hai, fee list par nahi.

---

## 9. Payment

Voucher par **Record payment**:

- **KuickPay** — parent ne bank se pay kiya ho, ya callback aa chuka ho. Reference likhein.
- **Cash** ya **Bank** — campus ne khud wasool kiya ho.

Jab payment **paid** ho jaye tab hi issue ka button aata hai. KuickPay se seedha payment tab lagti hai jab bank inquiry us 18-digit ID par aaye.

---

## 10. Course issue

Paid voucher par **Issue course** dabayein.

- Sirf us voucher ki titles aur unki copies stock se kat-ti hain.
- Full course aur Customize alag rehte hain. Customize ko full set nahi mana jata.
- Student list par **Course issued** aur session lag jata hai.
- Payment paid na ho, ya stock kam ho, to issue nahi hota.

---

## 11. Damage, return, adjustment

**Adjustments** par teen type hain:

- **damage** — kharab stock
- **return_warehouse** — campus se warehouse wapas
- **adjustment** — quantity theek karna (plus ya minus)

Reason kam az kam 8 harf ka ho. **Submit for approval** ke baad doosra authorized user **Approve** kare. Approve ke baad stock badalta hai. Jo user ne request ki hai, woh khud approve nahi kar sakta. Super Admin kar sakta hai.

---

## 12. Dashboard aur reports

**Dashboard** par sale, paid/unpaid vouchers, collection, received, issued, available, damaged, low aur excess stock, aur projection dikhte hain.

Campus table mein sale, collection, aur inventory hain. Region table mein inventory aur collection hain.

**Exceptions** par card dabayein. Neeche us case ki rows khulti hain:

- Paid but not issued
- Receiving pending
- Stock difference
- Low stock
- Excess stock
- PO aur dispatch ka farq
- Receiving aur inventory ka farq
- Projection aur sale ka farq

**Reports** par Inventory, Sales & collection, Course issuance, Projection & performance, Stock transfer, aur Reconciliation hain. **Excel** se download hota hai.

Reconciliation purchase order se available stock tak quantity aur amount dikhati hai.

---

## 13. Jo is flow se bahar hai

Course list ki books **counter sale** se nahi bikti. Wahan se stock nahi kat-ta. Unka raasta voucher → payment → issue hai.

Counter sirf un titles ke liye hai jo course list mein nahi hain.

---

## 14. Saal ke amal ka short order

1. **Books** par naye session ki final price save karein, phir class set apply karein.
2. Campus **Demand** submit kare.
3. Master **Send to campus** kare. Excel/PDF warehouse ko dein.
4. Campus **Receiving** par good, damaged, missing, aur comment save kare.
5. Zarurat ho to Extra mark karein aur master shuffle kare.
6. **Vouchers** banayein, payment course ledger par aaye, phir **Issue**.
7. **Stock** se sold aur remaining dekhein.

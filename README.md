# Spend (ต้นแบบ PWA ขั้นที่ 1)

แอปจดรายจ่ายส่วนตัวบน Android: บันทึกเร็ว, แชร์สลิปเข้าแอป, AI อ่านสลิป, งบรายรอบเงินเดือน, ใช้ได้อีกวันนี้

## ไฟล์
- `index.html`, `app.js`, `logic.js` — ตัวแอป (logic.js ไม่แตะ DOM จึงทดสอบด้วย node ได้)
- `sw.js`, `manifest.webmanifest`, `icon-*.png` — ทำให้ติดตั้งได้ และรับ "แชร์รูป" จากแอปอื่น
- `worker.js` — proxy (Cloudflare Worker) ถือ API key แทนแอป
- `logic.test.js` — `node logic.test.js`

## ติดตั้งใช้งาน
1. **โฮสต์เป็น HTTPS** (จำเป็นสำหรับ PWA): เช่น GitHub Pages หรือ Cloudflare Pages อัปโหลดทั้งโฟลเดอร์ (ยกเว้น worker.js)
2. **Proxy:** สร้าง Cloudflare Worker ใส่โค้ด `worker.js` แล้วตั้งค่า
   - Secret `ANTHROPIC_API_KEY`, Secret `APP_TOKEN` (ตั้งเองยาว ๆ)
   - Variable `ALLOWED_ORIGIN` = origin ของเว็บแอป เช่น `https://ชื่อคุณ.github.io`
3. เปิดแอปใน Chrome บน Android → เมนู ⋮ → **ติดตั้งแอป / Add to Home screen**
4. ในแอป: ตั้งค่า → ใส่งบ, ค่าใช้จ่ายประจำ, วันเงินเดือน, URL proxy, APP_TOKEN
5. ในแอปธนาคาร กดแชร์สลิป → เลือก **Spend**

ถ้าไม่ตั้ง proxy แอปยังใช้ได้ แต่ต้องกรอกยอดเอง (รูปสลิปขึ้นให้ดูประกอบ)

## ข้อจำกัดที่รู้
- ข้อมูลอยู่ในเครื่อง (IndexedDB) ล้างข้อมูลเบราว์เซอร์แล้วหาย → ใช้ "ส่งออก CSV" สำรอง
- แก้ไฟล์ shell แล้วต้องเพิ่มเลขเวอร์ชัน `CACHE` ใน `sw.js` ไม่งั้นเครื่องเก่าไม่อัปเดต
- ยังไม่มี: เตือนบิล/บัตร, Best Card, ผ่อน/หนี้ (ขั้นที่ 2)

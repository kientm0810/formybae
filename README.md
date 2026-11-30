# Kim Giá Dashboard

Dashboard hiển thị giá vàng miếng SJC tại Việt Nam và giá XAU/USD thế giới. Ứng dụng dùng Node.js thuần, không có dependency runtime, có cache server 60 giây và tự làm mới giao diện mỗi 5 phút.

Biểu đồ cho phép chuyển giữa giá thế giới (USD/oz) và giá SJC Việt Nam (VNĐ/lượng), với các khoảng 24 giờ, 7 ngày, 1 tháng, 3 tháng, 1 năm và 5 năm. Có thể chia sẻ trực tiếp lựa chọn bằng URL, ví dụ `/?market=vietnam&range=1y`.

## Chạy bằng Docker

```bash
docker compose up -d --build
```

Mở `http://localhost:8000`. Kiểm tra sức khỏe tại `http://localhost:8000/healthz`.

## Chạy trực tiếp

Yêu cầu Node.js 20 trở lên:

```bash
npm start
```

Biến môi trường:

- `PORT`: cổng HTTP, mặc định `8000`.
- `HOST`: địa chỉ bind, mặc định `0.0.0.0`.
- `CACHE_TTL_MS`: thời gian cache dữ liệu, mặc định `60000` ms.

## Deploy lên Google Cloud Run

```bash
gcloud builds submit --tag REGION-docker.pkg.dev/PROJECT_ID/REPOSITORY/kim-gia
gcloud run deploy kim-gia \
  --image REGION-docker.pkg.dev/PROJECT_ID/REPOSITORY/kim-gia \
  --region REGION \
  --allow-unauthenticated \
  --port 8000
```

Thay `REGION`, `PROJECT_ID`, `REPOSITORY` bằng giá trị của dự án GCP. Container cũng có thể chạy trên Compute Engine với `docker compose`; mở firewall TCP port 8000 hoặc đặt Nginx phía trước và proxy đến `127.0.0.1:8000`.

## Nguồn dữ liệu

- Giá vàng trong nước: feed công khai của [taichinh.com](https://taichinh.com/api).
- Giá vàng thế giới và chuỗi 24 giờ: [XAUS](https://xaus.com/api/).
- Lịch sử SJC: [SJC Price dataset](https://github.com/vkhuy/SJC-price) và dữ liệu trong ngày của PNJ.

Dữ liệu chỉ mang tính tham khảo, không phải khuyến nghị đầu tư.

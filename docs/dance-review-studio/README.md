# Dance Review Studio — V5-R5
Preview riêng cho catalogue V5-R4 (93 động tác: 81 Dance, 12 Finish). Không sửa gameplay hoặc retarget M3.
 
## Nghiệm thu trên iPhone
1. Lưu file riêng `V5-R4-Motion-Bank.json` vào Files, rồi mở đường dẫn Preview trong Safari. Nếu Vercel hỏi, đăng nhập tài khoản đã có quyền Preview.
2. Chọn **Mở bộ 93 motion riêng tư** một lần; file chỉ được đọc và lưu trên thiết bị. Chọn Dance hoặc Finish, bật bộ lọc, rồi chạm tên motion. Checkbox dùng để xếp playlist; ô **Nghiệm thu** và ghi chú không phụ thuộc checkbox. F04 có badge chấp nhận sơ bộ của Owner, không phải Accepted mặc định.
3. **Play All** dùng danh sách đang lọc. **Play Selected** dùng toàn bộ các motion đã chọn trong tab (kể cả bị bộ lọc ẩn). **Clear Selection** chỉ xóa lựa chọn của tab hiện tại. **Gọn HUD** và **Toàn màn** giúp xem rõ tư thế. Fixed giữ camera cố định trong một clip; Follow là đối chứng.
4. Để rehearsal, chọn tối thiểu một Dance và một Finish, chọn **Gameplay Rehearsal → Play Selected**. Auto SPACE hoặc chạm SPACE ở ô Dance/Finish; Rest và RestFinish không chọn motion mới. Rehearsal là một chu kỳ thử riêng: test 39 ô level đúng ngân sách 1/2/3/4/5/6/6/6/6, sau đó 4 ô RestFinish có ngân sách trong bài thử; ô Ready là intro. Pocket Voltage là nhạc sandbox nguyên tác từ route có sẵn; Studio Click là phương án không cần tải nhạc. WebAudio là clock của rehearsal, không phải scheduler gameplay. Nguồn ngắn hơn cửa sổ được nối vòng có chuyển pose; không kéo giãn hoặc sửa dữ liệu motion gốc. Chỉ AUDIO END kết thúc chạy tự động; có thể Dừng thủ công.
5. **Export JSON/CSV** trước khi đổi thiết bị hoặc xóa dữ liệu Safari. **Import Review** phục hồi trạng thái, ghi chú và checkbox của các ID có trong file; không gửi lên máy chủ. File review và motion bank là hai tệp khác nhau.
 
## Phạm vi và giới hạn
- V5-R4 nguồn giữ nguyên. Motion Bank chứa tọa độ hiển thị 3D lượng tử hóa mm từ nguồn đã khóa; không bao gồm dữ liệu thô, video tham chiếu hoặc nhạc thương mại. Không tải Motion Bank lên repo công khai; branch chỉ chứa giao diện.
- Một Canvas chiếu skeleton 3D, không WebGL/M3, lazily decode motion khi cần và lưu tối đa 8 clip đã decode. Stick Figure không xác nhận retarget hoặc va chạm trên VRM.
- Crossfade lấy pose hiện tại và đưa nhân vật về hệ tọa độ stage, không hard-clamp hoặc cộng dồn XZ. Chưa xác nhận khóa tiếp xúc bàn tay/chân cho mọi cặp floorwork tùy ý. Một lựa chọn Finish được dùng mỗi lần rehearsal; bật Shuffle để đổi ngẫu nhiên theo lượt phát.
- Safari vật lý cần Owner kiểm tra. Local storage/IndexedDB có thể bị Safari xóa hoặc khác nhau giữa các alias.

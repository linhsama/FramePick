import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  FolderOpen,
  HardDrive,
  Images,
  Layers,
  ShieldCheck,
  Tag,
  Upload,
} from 'lucide-react';
import { readDroppedFiles } from '../lib/local';

interface SignedOutLandingProps {
  onSignIn: () => void;
  onPickLocalFiles?: (files: FileList | File[]) => void;
  isSigningIn: boolean;
  notice?: string | null;
}

export function SignedOutLanding({
  onSignIn,
  onPickLocalFiles,
  isSigningIn,
  notice,
}: SignedOutLandingProps) {
  const [imageError, setImageError] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const dragDepthRef = useRef(0);
  const localInputRef = useRef<HTMLInputElement>(null);
  const localFilesInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = localInputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
      (el as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true;
    }
  }, [onPickLocalFiles]);

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onPickLocalFiles) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    if (!isDragging) setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onPickLocalFiles) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onPickLocalFiles) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (!onPickLocalFiles) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    setDropNotice(null);

    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      try {
        const { files } = await readDroppedFiles(e.dataTransfer.items);
        if (files.length > 0) {
          onPickLocalFiles(files);
          return;
        }
      } catch {
        // Fallback below
      }
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onPickLocalFiles(Array.from(e.dataTransfer.files));
    } else {
      setDropNotice('Không tìm thấy tệp ảnh hợp lệ trong mục vừa thả.');
    }
  };

  return (
    <div
      className="min-h-screen bg-[#0C0D10] text-[#F4F4F6] flex flex-col relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Full-viewport drag overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-[#0C0D10]/90 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none animate-fp-backdrop">
          <div className="max-w-md w-full rounded-2xl border-2 border-dashed border-[#F2B705] bg-[#14161B] p-10 text-center flex flex-col items-center gap-3">
            <Upload className="w-9 h-9 text-[#F2B705]" />
            <p className="font-display text-lg font-semibold text-[#F4F4F6]">
              Thả thư mục ảnh vào đây để tự lọc ngay
            </p>
            <p className="text-xs text-[#9CA3AF]">
              Xử lý trực tiếp trên trình duyệt · Không tải lên mạng · Không xoá ảnh gốc
            </p>
          </div>
        </div>
      )}

      {/* Top Bar Contract: 3 zones, 1-line */}
      <header className="w-full max-w-[1280px] mx-auto px-6 md:px-10 h-16 flex items-center justify-between gap-8 border-b border-[#1E2127]">
        <a
          href="/"
          className="font-display text-lg font-bold tracking-tight text-[#F4F4F6] whitespace-nowrap shrink-0"
        >
          FramePick
        </a>
        <nav className="hidden md:flex items-center gap-7 text-sm text-[#9CA3AF]">
          <a
            href="#workflow"
            className="hover:text-[#F4F4F6] transition-colors whitespace-nowrap shrink-0"
          >
            Quy trình lọc
          </a>
          <a
            href="#safety"
            className="hover:text-[#F4F4F6] transition-colors whitespace-nowrap shrink-0"
          >
            An toàn dữ liệu
          </a>
        </nav>
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onSignIn}
            disabled={isSigningIn}
            className="px-4 py-2 text-xs font-semibold rounded-md bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSigningIn ? 'Đang kết nối...' : 'Kết nối Drive'}
          </button>
        </div>
      </header>

      {/* Main Split Hero */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-6 md:px-10 py-10 md:py-14 flex flex-col gap-12">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Left editorial column */}
          <div className="lg:col-span-7 flex flex-col justify-center gap-6 py-4">
            <p className="text-xs font-medium tracking-wide text-[#F2B705]">
              Công cụ lọc ảnh cho Google Drive & máy tính
            </p>
            <h1 className="font-display text-[clamp(2.25rem,4vw,3.5rem)] leading-[1.08] font-bold tracking-tight text-[#F4F4F6] text-balance">
              1-Click gom ảnh chụp trùng, chọn tấm OK nhất và giữ nguyên ảnh gốc
            </h1>
            <p className="text-base leading-relaxed text-[#A1A7B3] max-w-[60ch]">
              Kéo thả thẳng thư mục ảnh trên máy vào đây (không cần đăng nhập) hoặc kết nối Google
              Drive. FramePick tự động gom loạt ảnh chụp liên tiếp, chấm độ nét & ánh sáng, soi đối
              chiếu 2 ảnh đồng bộ và xuất thư mục lọc gọn gàng.
            </p>

            <div className="flex flex-col items-start gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  className="gsi-material-button focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2B705]"
                >
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span>{isSigningIn ? 'Đang mở đăng nhập...' : 'Sign in with Google'}</span>
                  </div>
                </button>

                {onPickLocalFiles && (
                  <>
                    <input
                      ref={localInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          onPickLocalFiles(Array.from(e.target.files));
                        }
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={localFilesInputRef}
                      type="file"
                      multiple
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          onPickLocalFiles(Array.from(e.target.files));
                        }
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => localInputRef.current?.click()}
                      className="h-11 px-4 rounded-md border border-[#3A3F4B] bg-[#14161A] hover:border-[#F2B705] hover:text-[#F2B705] text-sm font-medium text-[#F4F4F6] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <HardDrive className="w-4 h-4" />
                      Mở thư mục trên máy tính
                    </button>
                    <button
                      type="button"
                      onClick={() => localFilesInputRef.current?.click()}
                      className="h-11 px-3.5 rounded-md border border-[#2C313C] bg-[#121418] hover:border-[#9CA3AF] text-xs font-medium text-[#C7CBD4] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Images className="w-3.5 h-3.5" />
                      Chọn nhiều ảnh
                    </button>
                  </>
                )}
              </div>

              <p className="text-xs text-[#7C8494]">
                Mẹo nhanh: Kéo thả trực tiếp cả thư mục ảnh vào màn hình này để lọc ngay lập tức ·
                Ảnh gốc trên máy tính &amp; Drive giữ nguyên 100%.
              </p>

              {(notice || dropNotice) && (
                <p
                  role="alert"
                  className="text-sm text-[#FCA5A5] bg-[#2A1416] border border-[#5B262A] rounded-md px-3.5 py-2.5 max-w-lg"
                >
                  {dropNotice || notice}
                </p>
              )}
            </div>
          </div>

          {/* Right studio photograph column */}
          <div className="lg:col-span-5 relative rounded-xl overflow-hidden bg-[#16181D] border border-[#242830] min-h-[340px] lg:min-h-[460px]">
            {!imageError ? (
              <img
                src="/src/assets/images/studio_contact_sheet_1798272504334.jpg"
                alt="Bảng soi phim và ống kính máy ảnh trong phòng tối"
                referrerPolicy="no-referrer"
                onError={() => setImageError(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-8 text-center bg-gradient-to-br from-[#1A1D24] to-[#0E1014]">
                <Camera className="w-10 h-10 text-[#F2B705]" />
                <p className="text-sm text-[#A1A7B3]">Bàn lọc ảnh kỹ thuật số cho nhiếp ảnh gia</p>
              </div>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#0C0D10]/90 via-[#0C0D10]/40 to-transparent" />
            <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-xs text-[#D4D7DE]">
              <span>So sánh đồng bộ · Tự chọn ảnh nét</span>
              <span className="font-mono tabular-nums text-[#F2B705]">Không xoá gốc</span>
            </div>
          </div>
        </section>

        {/* Full-width 3-column workflow strip below hero split */}
        <section
          id="workflow"
          className="border-t border-[#1E2127] pt-10 grid grid-cols-1 md:grid-cols-3 gap-8"
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2 text-[#F2B705]">
              <Layers className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                01. Gom nhóm &amp; đối chiếu 3 lớp
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-[#949BAA]">
              Kết hợp thời gian chụp EXIF, kiểm tra chủ thể / bối cảnh / nội dung và đối chiếu AI
              để gom chính xác loạt ảnh trùng mà không gom nhầm người khác nhau.
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2 text-[#F2B705]">
              <Tag className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                02. Duyệt nhanh ít thao tác
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-[#949BAA]">
              Tự động chấm nét, gắn thẻ AI, chia buổi chụp, hỗ trợ chọn hàng loạt (Shift+Click),
              hoàn tác Ctrl+Z và soi từng nhóm liên hoàn bằng bàn phím.
            </p>
          </div>

          <div id="safety" className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2 text-[#F2B705]">
              <FolderOpen className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                03. Xuất thư mục riêng an toàn
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-[#949BAA]">
              Không bao giờ xoá hay di chuyển ảnh gốc. Sao chép trực tiếp sang thư mục mới, đóng
              gói ZIP chia sẵn nhãn, tạo lối tắt Drive hoặc xuất bảng báo cáo CSV.
            </p>
          </div>
        </section>
      </main>

      <footer className="w-full max-w-[1280px] mx-auto px-6 md:px-10 py-6 border-t border-[#1E2127] flex flex-wrap items-center justify-between gap-4 text-xs text-[#6B7280]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#9CA3AF]" />
          <span>Mã truy cập Google Drive chỉ lưu tạm trong bộ nhớ phiên làm việc này.</span>
        </div>
        <span>FramePick</span>
      </footer>
    </div>
  );
}

import benchLogoUrl from "../../assets/bench-logo.png";
import epikLogoUrl from "../../assets/epikbio-logo.png";
import { getCompanyCode, type CompanyCode } from "../../lib/auth";

interface LogoProps {
  /** 로고 이미지 높이(px). 이전 아이콘 크기 값을 그대로 받아 호출하는 곳을 바꾸지 않아도 된다. */
  iconSize?: number;
  /** 예전 글자 크기 값 (이미지 로고로 바뀌면서 쓰지 않는다) */
  textSize?: number;
  className?: string;
  /** true 면 앞의 원형 마크만 보이고 글자는 오른쪽에서부터 접힌다 (사이드바를 줄였을 때). 마크 위치는 그대로다. */
  markOnly?: boolean;
  /** 어느 회사 로고인지 (회사 분리). 없으면 지금 보고 있는 회사 */
  company?: CompanyCode;
}

// 두 로고 모두 왼쪽에 원형 마크(정사각형, 높이 = 너비) + 오른쪽 워드마크가 한 장의 이미지다.
// BENCH_CI-01.png 836x192, epikbio_logo1.png 1139x239
const LOGOS: Record<CompanyCode, { url: string; ratio: number; alt: string }> = {
  bench: { url: benchLogoUrl, ratio: 836 / 192, alt: "BENCH" },
  epik: { url: epikLogoUrl, ratio: 1139 / 239, alt: "EpikBio" },
};

export function Logo({ iconSize = 26, className = "", markOnly = false, company }: LogoProps) {
  const logo = LOGOS[company ?? getCompanyCode()];
  const height = Math.round(iconSize * 1.15);
  const fullWidth = Math.round(height * logo.ratio);
  return (
    <span
      className={`block overflow-hidden shrink-0 transition-[width] duration-150 ${className}`}
      style={{ height, width: markOnly ? height : fullWidth }}
    >
      <img src={logo.url} alt={logo.alt} style={{ height, width: fullWidth }} className="block max-w-none select-none" draggable={false} />
    </span>
  );
}

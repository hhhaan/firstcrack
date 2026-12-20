import { R2_TRANSFER_TIMEOUT_MS, withDeadline } from '@shared/lib/network-deadlines';
import { bbpKeyForUser, profileKeyForUser, requestUploadUrl } from '@shared/lib/r2';
import { BaseDirectory, exists, readTextFile } from '@tauri-apps/plugin-fs';

export const uploadRoastProfile = async (sessionId: string, userId: string): Promise<string | null> => {
    // A read failure propagates to the upload mutation, which reports it once.
    const tsvContent = await readTextFile(`session_${sessionId}.tsv`, {
        baseDir: BaseDirectory.AppLocalData,
    });

    const uploadUrl = await requestUploadUrl(sessionId, 'profile', userId);
    const res = await fetch(uploadUrl, {
        method: 'PUT',
        body: tsvContent,
        headers: { 'Content-Type': 'text/tab-separated-values' },
        signal: withDeadline(R2_TRANSFER_TIMEOUT_MS),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`R2 upload failed (${res.status})${text ? `: ${text}` : ''}`);
    }

    return profileKeyForUser(userId, sessionId);
};

/** BBP 커브 업로드. 로컬 파일 없으면(첫 배치/무료 플랜 등) null. */
export const uploadBbpProfile = async (sessionId: string, userId: string): Promise<string | null> => {
    const path = `bbp_${sessionId}.tsv`;
    // 파일 부재는 정상 경로(BBP 없는 배치). 읽기 실패는 업로드 뮤테이션이 한 번 보고한다.
    if (!(await exists(path, { baseDir: BaseDirectory.AppLocalData }))) return null;
    const tsvContent = await readTextFile(path, { baseDir: BaseDirectory.AppLocalData });

    const uploadUrl = await requestUploadUrl(sessionId, 'bbp', userId);
    const res = await fetch(uploadUrl, {
        method: 'PUT',
        body: tsvContent,
        headers: { 'Content-Type': 'text/tab-separated-values' },
        signal: withDeadline(R2_TRANSFER_TIMEOUT_MS),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`R2 BBP upload failed (${res.status})${text ? `: ${text}` : ''}`);
    }

    return bbpKeyForUser(userId, sessionId);
};

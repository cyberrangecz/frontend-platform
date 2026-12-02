import { inject, Injectable, signal, WritableSignal } from '@angular/core';
import { map, Observable, of, switchMap } from 'rxjs';
import { AttachmentByteStore, AttachmentKind } from './attachment-byte-store.service';

interface DefinitionScope {
    holders: number;
    urls: Map<string, string>;
    available: WritableSignal<ReadonlySet<string>>;
    postersAbsent: Set<string>;
    runId?: number | undefined;
    releaseTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Blob URLs of downloaded files and posters, grouped by definition, over bytes kept in a store every
 * tab shares. A definition's URLs live in this tab while at least one view of it holds the
 * definition and are revoked once the last holder lets go; the stored bytes outlive them, so a
 * reload or another tab reads them without downloading.
 */
@Injectable({ providedIn: 'root' })
export class AttachmentUrlCache {
    private readonly store = inject(AttachmentByteStore);
    private readonly scopes = new Map<number, DefinitionScope>();

    /**
     * Registers a view of the definition and returns the function that ends that hold. A view inside
     * a training run names the run, so the bytes it stores are deleted when the run finishes. The
     * URLs are revoked on the macrotask after the last hold ends, unless the definition is held
     * again by then, so a page replacing another page of the same definition keeps them.
     */
    hold(definitionId: number, runId?: number): () => void {
        const scope = this.scopes.get(definitionId) ?? this.openScope(definitionId);
        clearTimeout(scope.releaseTimer);
        scope.releaseTimer = undefined;
        scope.holders++;
        if (runId !== undefined) {
            scope.runId = runId;
        }

        let ended = false;
        return () => {
            if (ended) {
                return;
            }
            ended = true;
            if (--scope.holders === 0) {
                scope.releaseTimer = setTimeout(() => this.revokeScope(definitionId, scope));
            }
        };
    }

    /**
     * Whether the bytes are at hand without a transfer, in this tab or in the shared store. Reads a
     * signal, so a reactive caller follows the store's index as it loads.
     */
    has(definitionId: number, kind: AttachmentKind, hash: string): boolean {
        return this.scopes.get(definitionId)?.available().has(keyOf(kind, hash)) ?? false;
    }

    /** Whether the file is known to have no poster, so asking the server for one is pointless. */
    lacksPoster(definitionId: number, hash: string): boolean {
        return this.scopes.get(definitionId)?.postersAbsent.has(hash) ?? false;
    }

    /** Remembers, while the definition is held, that the file has no poster. */
    notePosterAbsent(definitionId: number, hash: string): void {
        this.scopes.get(definitionId)?.postersAbsent.add(hash);
    }

    /** The URL of the bytes held in this tab or in the shared store; undefined when neither has them. */
    storedUrl(definitionId: number, kind: AttachmentKind, hash: string): Observable<string | undefined> {
        const url = this.scopes.get(definitionId)?.urls.get(keyOf(kind, hash));
        if (url) {
            return of(url);
        }
        return this.store
            .read(definitionId, kind, hash)
            .pipe(map((blob) => blob && this.urlOf(definitionId, keyOf(kind, hash), blob)));
    }

    /**
     * Keeps downloaded bytes in the shared store and returns their URL. Bytes arriving after their
     * definition was released are neither stored nor cached, and their URL is already revoked.
     */
    keep(definitionId: number, kind: AttachmentKind, hash: string, blob: Blob): string {
        const scope = this.scopes.get(definitionId);
        if (scope) {
            this.store.write(definitionId, kind, hash, blob, scope.runId).subscribe();
        }
        return this.urlOf(definitionId, keyOf(kind, hash), blob);
    }

    /** The URL of the stored bytes, or of the blob `load` emits, which is kept; undefined when `load` emits no blob. */
    resolve(
        definitionId: number,
        kind: AttachmentKind,
        hash: string,
        load: () => Observable<Blob | undefined>,
    ): Observable<string | undefined> {
        return this.storedUrl(definitionId, kind, hash).pipe(
            switchMap((url) =>
                url ? of(url) : load().pipe(map((blob) => blob && this.keep(definitionId, kind, hash, blob))),
            ),
        );
    }

    private openScope(definitionId: number): DefinitionScope {
        const scope: DefinitionScope = { holders: 0, urls: new Map(), available: signal(new Set()), postersAbsent: new Set() };
        this.scopes.set(definitionId, scope);
        this.store
            .keys(definitionId)
            .subscribe((keys) =>
                scope.available.update((available) => new Set([...available, ...keys.map(({ kind, hash }) => keyOf(kind, hash))])),
            );
        return scope;
    }

    /** The one URL of the key in this tab, created for the blob when none exists yet. */
    private urlOf(definitionId: number, key: string, blob: Blob): string {
        const scope = this.scopes.get(definitionId);
        const existing = scope?.urls.get(key);
        if (existing) {
            return existing;
        }
        const url = URL.createObjectURL(blob);
        if (!scope) {
            URL.revokeObjectURL(url);
            return url;
        }
        scope.urls.set(key, url);
        scope.available.update((available) => new Set(available).add(key));
        return url;
    }

    private revokeScope(definitionId: number, scope: DefinitionScope): void {
        scope.urls.forEach((url) => URL.revokeObjectURL(url));
        this.scopes.delete(definitionId);
    }
}

function keyOf(kind: AttachmentKind, hash: string): string {
    return `${kind}/${hash}`;
}

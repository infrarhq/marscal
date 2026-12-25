import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { useT } from "../i18n";
import { type Crop, drawCrop, openPhoto, type Picture, photoFile } from "../lib/pictures";
import { useMe, useSession } from "../session";
import { PictureControl } from "./PictureControl";
import { Avatar, Button, Dialog, ErrorNote, useAction, useToast } from "./ui";

/** Side of the preview on screen, in CSS pixels. */
const VIEW = 240;
const MAX_ZOOM = 4;

/** The person's own photo. It is saved on its own, apart from the form around it. */
export function ProfilePhoto({ name }: { name: string }) {
  const t = useT();
  const me = useMe();
  const { refresh } = useSession();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const saving = useAction();
  const [picture, setPicture] = useState<Picture>();

  async function save(crop: Crop) {
    if (!picture) return;
    const saved = await saving.run(async () => {
      await api.setPhoto(await photoFile(picture, crop));
      await refresh();
      return true;
    });
    if (!saved) return;
    setPicture(undefined);
    toast(t("settings.photo.saved"), "success");
  }

  async function remove() {
    const removed = await run(async () => {
      await api.removePhoto();
      await refresh();
      return true;
    });
    if (removed) toast(t("settings.photo.removed"), "success");
  }

  return (
    <>
      <PictureControl
        preview={<Avatar name={name} image={me.image} size="xl" />}
        title={t("settings.photo.title")}
        hint={t(me.image ? "settings.photo.hint" : "settings.photo.hintNone")}
        present={Boolean(me.image)}
        uploadLabel={t("settings.photo.upload")}
        busy={busy}
        error={error}
        onFile={(file) =>
          void run(async () => {
            saving.setError(undefined);
            setPicture(await openPhoto(file));
          })
        }
        onRemove={() => void remove()}
      />
      {picture && (
        <PhotoDialog
          picture={picture}
          busy={saving.busy}
          error={saving.error}
          onClose={() => setPicture(undefined)}
          onSave={(crop) => void save(crop)}
        />
      )}
    </>
  );
}

/** Choose the part of a photo that fills the circle: drag it, use the arrow keys, zoom. */
function PhotoDialog({
  picture,
  busy,
  error,
  onClose,
  onSave,
}: {
  picture: Picture;
  busy: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (crop: Crop) => void;
}) {
  const t = useT();
  const zoomId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = picture;
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: width / 2, y: height / 2 });

  const side = Math.min(width, height) / zoom;
  /** Keeps the circle full, whatever the zoom. */
  const within = (at: number, size: number) => Math.min(Math.max(at, side / 2), size - side / 2);
  const x = within(center.x, width);
  const y = within(center.y, height);
  const crop: Crop = { x: x - side / 2, y: y - side / 2, side };

  useEffect(() => {
    if (canvas.current)
      drawCrop(canvas.current, picture, { x: x - side / 2, y: y - side / 2, side });
  }, [picture, x, y, side]);

  /** Moves the photo by a distance on the screen. */
  const move = (dx: number, dy: number) =>
    setCenter({
      x: within(x - (dx * side) / VIEW, width),
      y: within(y - (dy * side) / VIEW, height),
    });
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.movementX, e.movementY);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[
      e.key
    ];
    if (!step) return;
    e.preventDefault();
    move(step[0] ?? 0, step[1] ?? 0);
  };
  const density = Math.min(3, Math.max(1, window.devicePixelRatio || 1));

  return (
    <Dialog
      size="sm"
      title={t("settings.photo.adjust")}
      description={t("settings.photo.adjustHint")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => onSave(crop)}>
            {t("settings.photo.save")}
          </Button>
        </>
      }
    >
      <div className="photo-crop">
        <button
          type="button"
          className="photo-crop-view"
          aria-label={t("settings.photo.move")}
          disabled={busy}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={onPointerMove}
          onKeyDown={onKeyDown}
        >
          <canvas ref={canvas} width={VIEW * density} height={VIEW * density} />
        </button>
        <div className="photo-crop-zoom">
          <label htmlFor={zoomId}>{t("settings.photo.zoom")}</label>
          <input
            id={zoomId}
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            disabled={busy}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </div>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

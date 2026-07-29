from __future__ import annotations

from pydantic import BaseModel, Field

from app.services.export import ExportFormat, ExportOptions, QualityPreset


class TrackMixSpec(BaseModel):
    gain: float = Field(default=1.0, ge=0.0, le=4.0)
    muted: bool = False


class ExportOptionsSpec(BaseModel):
    """Optional encoding/post-processing knobs. Quality applies to every
    export; the post-processing fields (loudness, fades) apply to the mix
    export only and are ignored elsewhere — stem and ZIP exports stay
    faithful copies of the separated audio."""

    quality: QualityPreset = QualityPreset.standard
    loudnessNormalize: bool = False
    loudnessTargetLufs: float = Field(default=-14.0, ge=-30.0, le=-8.0)
    fadeInSeconds: float = Field(default=0.0, ge=0.0, le=30.0)
    fadeOutSeconds: float = Field(default=0.0, ge=0.0, le=30.0)
    tempo: float = Field(default=1.0, ge=0.25, le=4.0)
    pitchSemitones: float = Field(default=0.0, ge=-12.0, le=12.0)

    def to_options(self) -> ExportOptions:
        return ExportOptions(
            quality=self.quality,
            loudness_normalize=self.loudnessNormalize,
            loudness_target_lufs=self.loudnessTargetLufs,
            fade_in_seconds=self.fadeInSeconds,
            fade_out_seconds=self.fadeOutSeconds,
            tempo=self.tempo,
            pitch_semitones=self.pitchSemitones,
        )


class StemExportRequest(BaseModel):
    stem: str
    format: ExportFormat = ExportFormat.wav
    options: ExportOptionsSpec = Field(default_factory=ExportOptionsSpec)


class AllExportRequest(BaseModel):
    format: ExportFormat = ExportFormat.wav
    options: ExportOptionsSpec = Field(default_factory=ExportOptionsSpec)


class MixExportRequest(BaseModel):
    format: ExportFormat = ExportFormat.wav
    # Per-stem gain/mute. Solo is resolved to a muted-set by the client.
    tracks: dict[str, TrackMixSpec] = Field(default_factory=dict)
    options: ExportOptionsSpec = Field(default_factory=ExportOptionsSpec)


class ExportResponse(BaseModel):
    exportId: str
    filename: str
    sizeBytes: int
    format: str
    downloadUrl: str

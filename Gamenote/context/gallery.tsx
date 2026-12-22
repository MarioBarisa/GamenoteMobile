import {createContext, useContext, useState, type ReactNode} from "react";
import type {GalleryItem} from "@/hooks/useLocalScreenshots";

type Gallery = {
    images: GalleryItem[];
    initialIndex: number;
    onSelect: (index: number) => void;
};

const GalleryContext = createContext<{
    gallery: Gallery | null;
    setGallery: (gallery: Gallery | null) => void;
} | null>(null);

export function GalleryProvider({children}: {children: ReactNode}) {
    const [gallery, setGallery] = useState<Gallery | null>(null);
    return <GalleryContext.Provider value={{gallery, setGallery}}>{children}</GalleryContext.Provider>;
}

export function useGallery() {
    const context = useContext(GalleryContext);
    if (!context) throw new Error("GalleryProvider");
    return context;
}

import {Redirect} from "expo-router";
import {useEffect, useState} from "react";
import ImageGallery from "@/components/ImageGallery";
import {useGallery} from "@/context/gallery";

export default function GalleryScreen() {
    const {gallery, setGallery} = useGallery();
    const [opened] = useState(gallery);
    useEffect(() => { setGallery(null); }, [setGallery]);

    if (!opened?.images[opened.initialIndex]) return <Redirect href="/"/>;
    return <ImageGallery {...opened}/>;
}

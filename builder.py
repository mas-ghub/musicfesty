# build.py - Creates the asset manifest for the Service Worker.
# This script finds every local file needed for the PWA to work offline.

import os
import json

def create_asset_manifest():
    """
    Scans the project directory for all necessary assets (HTML, CSS, JS, data,
    images, audio) and creates a JSON manifest file for the service worker to cache.
    """
    print("--- Creating asset manifest for Service Worker ---")
    
    # Start with the core app shell files
    assets = [
        './',
        './index.html',
        './css/style.css',
        './js/app.js',
        './data/EOTR2025.json',
        './data/artist-map.json',
        './data/artist-details.json',
        './manifest.webmanifest',
    ]
    print("Found core app files.")

    # --- Automatically add all files from specific directories ---

    # Add all icons from the 'icons' folder
    icons_dir = './icons'
    if os.path.exists(icons_dir):
        icon_files = [f'./icons/{filename}' for filename in os.listdir(icons_dir)]
        assets.extend(icon_files)
        print(f"Found {len(icon_files)} icon files.")

    # Add all downloaded images
    image_dir = './data/artists/images'
    if os.path.exists(image_dir):
        image_files = [f'./data/artists/images/{filename}' for filename in os.listdir(image_dir)]
        assets.extend(image_files)
        print(f"Found {len(image_files)} image files.")

    # Add all downloaded audio
    audio_dir = './data/artists/audio'
    if os.path.exists(audio_dir):
        audio_files = [f'./data/artists/audio/{filename}' for filename in os.listdir(audio_dir)]
        assets.extend(audio_files)
        print(f"Found {len(audio_files)} audio files.")
    
    # --- Write the final manifest file ---
    output_filename = 'asset-manifest.json'
    with open(output_filename, 'w') as f:
        json.dump(assets, f, indent=2)
    
    print("\n--- BUILD COMPLETE! ---")
    print(f"'{output_filename}' has been created with a total of {len(assets)} files.")
    print("Your service worker is now ready to cache all local assets.")

if __name__ == '__main__':
    create_asset_manifest()